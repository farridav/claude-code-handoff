import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { parseArgs, parseOutput, parseSessions } from '../hooks/register'

const AGENTS = JSON.stringify([{ pid: 42, cwd: '/home/sam/shop', kind: 'interactive', sessionId: 'def-456', name: 'Checkout', status: 'idle' }])

const ran = (exitCode: number, stdout: string) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/** Stands in for the engine and handoff.sh, which answers `exitCode`. */
function host(on: On, exitCode: number, stdout = '== Done ==') {
  const calls: string[][] = []
  const prompts: string[] = []
  const toasts: string[] = []
  const clock = mock.clock(on)
  on('process.run', (_, e) => {
    calls.push([...e.argv])
    // The pane's peer check: this machine is `desktop`, `laptop` answers with one session open and `nas` is asleep.
    if (e.argv[0] === 'hostname') return ran(0, 'desktop\n')
    if (e.argv[0] === 'ssh' && e.argv.at(-1)?.includes('claude agents')) return ran(0, AGENTS)
    if (e.argv[0] === 'ssh') return e.argv.includes('nas') ? ran(255, '') : ran(0, `${e.argv.at(-2) === 'laptop' ? 'laptop.lan' : 'desktop'}\n`)
    return ran(exitCode, stdout)
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('prompt.submit', (_, e) => (prompts.push(e.text), { text: e.text }))
  on('ui.toast', (_, e) => (toasts.push(e.text), { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'abc-123' }))
  on('session.root', () => ({ value: '/home/sam/ws' }))
  on('session.info', () => ({ value: { transcriptPath: '/home/sam/.claude/projects/-home-sam-ws/abc-123.jsonl' } }))
  return { calls, prompts, toasts, clock }
}

const run = (args: string) =>
  ({ command: 'handoff', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } }) as const

describe('parseArgs', () => {
  test('peers come from the argument, else the setting', () => {
    expect(parseArgs('laptop --dry-run', 'desktop, laptop')).toEqual({ peers: ['laptop'], isDryRun: true })
    expect(parseArgs('', 'desktop, laptop')).toEqual({ peers: ['desktop', 'laptop'], isDryRun: false })
    expect(parseArgs('', '')).toEqual({ peers: [], isDryRun: false })
  })
})

describe('/handoff', () => {
  test('runs the script with the session and peers, and tells Claude the session moved', async ($, on) => {
    const { calls, toasts } = host(on, 0)
    await $.session.start({ cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true })
    const result = await $.command.run(run('laptop'))
    const [argv] = calls
    expect(argv?.slice(0, 1)).toEqual(['bash'])
    expect(argv?.slice(2)).toEqual(['abc-123', '/home/sam/.claude/projects/-home-sam-ws/abc-123.jsonl', '/home/sam/ws', 'laptop'])
    expect(result.text).toBe('== Done ==')
    expect(result.context?.[0]).toMatch(/handed off/)
    expect(toasts).toEqual(['Handed off. Carry on over there.'])
  })

  test('with no peer answering, the desktop app asks Claude to continue in the cloud', async ($, on) => {
    const { prompts, clock } = host(on, 3, "[unreachable] can't reach laptop over ssh")
    await $.session.start({ cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true })
    const result = await $.command.run(run('laptop'))
    await clock.advance(0)
    expect(prompts[0]).toMatch(/Continue this session in the cloud/)
    expect(result.text).toMatch(/in the cloud instead/)
  })

  test('with no peer answering, the terminal only says so', async ($, on) => {
    const { prompts } = host(on, 3, "[unreachable] can't reach laptop over ssh")
    await $.session.start({ cwd: '/home/sam/ws', surface: 'terminal', isInteractive: true })
    const result = await $.command.run(run('laptop'))
    expect(prompts).toEqual([])
    expect(result.text).toMatch(/Continue in cloud/)
  })

  test('a failure partway is reported, not toasted', async ($, on) => {
    const { toasts } = host(on, 1, '[error] Claude Code isn\'t installed on laptop')
    await $.session.start({ cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true })
    const result = await $.command.run(run('laptop'))
    expect(result.text).toMatch(/^The handoff stopped partway:\n\[error\]/)
    expect(toasts).toEqual([])
  })

  test('no peers set asks for one, running nothing', async ($, on) => {
    const { calls } = host(on, 0)
    await $.session.start({ cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true })
    const result = await $.command.run(run(''))
    expect(calls).toEqual([])
    expect(result.text).toMatch(/No peers set/)
  })
})

const PANE = {
  plugin: 'handoff',
  component: 'Pane',
  requestId: 'handoff',
  props: { title: 'Handoff', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

describe('the pane', () => {
  test('bare /handoff opens it and checks each peer', { options: { peers: 'desktop, laptop, nas' } }, async ($, on) => {
    const { calls } = host(on, 0)
    await $.session.start({ cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true })
    const result = await $.command.run(run(''))
    expect(result.text).toMatch(/Handoff pane/)
    expect(calls.some(argv => argv[0] === 'bash')).toBe(false)

    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface })
      // Refresh waits on the check the command started, as a second ask joins the first.
      await ui.press({ key: 'refresh' })
      expect(await ui.find({ type: 'Text', text: surface === 'terminal' ? / · 1 of 2 machines ready$/ : /^1 of 2 machines ready$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^This machine$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^No answer$/ })).toBeDefined()
      expect((await ui.find({ key: 'preview:laptop' }))?.props.label).toBe(surface === 'desktop' ? 'Preview what moves' : 'preview')
      for (const name of ['desktop', 'nas']) expect(await ui.find({ key: `preview:${name}` })).toBeUndefined()
      await ui.unmount()
    }
  })

  test('it opens with the session when peers are set', { options: { peers: 'laptop' } }, async ($, on) => {
    const { calls } = host(on, 0)
    await $.session.start({ cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find({ key: 'preview:laptop' })).toBeDefined()
    expect(calls.some(argv => argv[0] === 'bash')).toBe(false)
    await ui.unmount()
  })

  test('a preview lists what moves, and only then offers the handoff', { options: { peers: 'laptop' } }, async ($, on) => {
    const { calls } = host(on, 0, '@ok\tWhole conversation\t2.4MB\n@warn\twebsite\twould park the changes\n== Done ==')
    await $.session.start({ cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true })
    await $.command.run(run(''))
    const runs = () => calls.filter(argv => argv[0] === 'bash').map(argv => argv.slice(5))
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'handoff' })).toBeUndefined()

    await ui.press({ key: 'preview:laptop' })
    expect(runs()).toEqual([['laptop', '--dry-run']])
    expect(await ui.find({ type: 'Text', text: /^What moves to laptop$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^would park the changes$/ })).toBeDefined()

    await ui.press({ key: 'handoff' })
    expect(runs().at(-1)).toEqual(['laptop'])
    expect(await ui.find({ type: 'Text', text: /^Handed off to laptop$/ })).toBeDefined()
    expect(await ui.find({ key: 'handoff' })).toBeUndefined()
    await ui.unmount()
  })
})

describe('remote control', () => {
  test("a peer's sessions are listed, and Remote Control is turned on for one there", { options: { peers: 'laptop' } }, async ($, on) => {
    const { calls, toasts } = host(on, 0, '[ok] Checkout is running on laptop with Remote Control on')
    await $.session.start({ cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ type: 'Text', text: /^Sessions on laptop$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^~\/shop · idle$/ })).toBeDefined()

    await ui.press({ key: 'remote:laptop:def-456' })
    const argv = calls.find(call => call[0] === 'bash')
    expect(argv?.slice(0, 2)).toEqual(['bash', '-c'])
    expect(argv?.at(4)).toMatch(/\/hooks\/remote-control\.sh$/)
    expect(argv?.filter(word => word === 'ssh')).toEqual(['ssh'])
    expect(argv?.at(-2)).toBe('laptop')
    expect(argv?.at(-1)).toBe(`bash -c "$(cat)" remote-control 'def-456'`)
    expect(toasts[0]).toMatch(/^Remote Control is on for Checkout/)
    await ui.unmount()
  })

  test('a refusal there is toasted in its own words', { options: { peers: 'laptop' } }, async ($, on) => {
    const { toasts } = host(on, 1, "[error] it's still running on laptop after being stopped")
    await $.session.start({ cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'remote:laptop:def-456' })
    expect(toasts[0]).toBe("Couldn't turn on Remote Control: it's still running on laptop after being stopped")
    await ui.unmount()
  })
})

describe('parseSessions', () => {
  test('reads claude agents --json, and nothing from anything else', () => {
    expect(parseSessions(AGENTS)).toEqual([{ id: 'def-456', name: 'Checkout', cwd: '/home/sam/shop', state: 'idle' }])
    expect(parseSessions('zsh: command not found: claude')).toEqual([])
  })
})

describe('parseOutput', () => {
  test('parts what moves and why it stopped from the text to read', () => {
    expect(parseOutput("== Repos ==\n@ok\tapi\tmain, 3 uncommitted\n\n  api: fine\n[error] couldn't resume it\n")).toEqual({
      text: "== Repos ==\n  api: fine\n[error] couldn't resume it",
      items: [{ state: 'ok', name: 'api', detail: 'main, 3 uncommitted' }],
      errors: ["couldn't resume it"],
    })
  })
})
