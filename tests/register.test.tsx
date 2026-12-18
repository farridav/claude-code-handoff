import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { briefing, parseSessions, stopWarning } from '../hooks/register'

const TRANSCRIPT = '/home/sam/.claude/projects/-home-sam-shop/def-456.jsonl'
const AGENTS = JSON.stringify([{ pid: 42, cwd: '/home/sam/shop', kind: 'interactive', sessionId: 'def-456', name: 'Checkout', status: 'idle', transcript: TRANSCRIPT }])
const SESSION = { id: 'def-456', name: 'Checkout', cwd: '/home/sam/shop', state: 'idle', transcript: TRANSCRIPT }

const ran = (exitCode: number, stdout: string) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/**
 * Stands in for the engine and the peers: this machine is `desktop`, `laptop` answers with one session open,
 * `desktop` answers as this machine, and `nas` is asleep. peer-check.sh answers for the peers, remote-control.sh `exitCode`.
 */
function host(on: On, exitCode = 0, stdout = '[ok] Checkout is running on laptop with Remote Control on') {
  const calls: string[][] = []
  const toasts: string[] = []
  mock.clock(on)
  on('process.run', (_, e) => {
    calls.push([...e.argv])
    if (e.argv[0] === 'hostname') return ran(0, 'desktop\n')
    // Teleport's copy prints where the transcript went and the folder here; the opener prints nothing.
    if (e.argv[0] === 'sh') return ran(0, e.argv[3] === 'import' ? '/home/me/.claude/handoff/imports/def-456.jsonl\n/home/me/shop\n' : '')
    if (e.argv[0] === 'bash' && e.argv[3] === 'peer-check') {
      const peer = e.argv.at(-2)
      if (peer === 'nas') return ran(255, '')
      return ran(0, peer === 'laptop' ? `laptop.lan\n${AGENTS}\n` : 'desktop\n[]\n')
    }
    return ran(exitCode, stdout)
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_, e) => (toasts.push(e.text), { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return { calls, toasts }
}

const PANE = {
  plugin: 'handoff',
  component: 'Pane',
  requestId: 'handoff',
  props: { title: 'Handoff', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const start = { cwd: '/home/sam/ws', surface: 'desktop', isInteractive: true } as const

describe('the pane', () => {
  test("lists each other machine's sessions, skipping this one", { options: { peers: 'desktop, laptop, nas' } }, async ($, on) => {
    host(on)
    await $.session.start(start)
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface })
      // Refresh waits on the check session.start began, as a second ask joins the first.
      await ui.press({ key: 'refresh' })
      expect(await ui.find({ type: 'Text', text: surface === 'terminal' ? / · 1 of 2 machines answered$/ : /^1 of 2 machines answered$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^~\/shop · idle$/ })).toBeDefined()
      expect((await ui.find({ key: 'remote:laptop:def-456' }))?.props.label).toBe(surface === 'desktop' ? 'Turn on Remote Control, to carry it on from here' : 'remote')
      expect(await ui.find({ type: 'Text', text: /^No answer over ssh$/ })).toBeDefined()
      await ui.unmount()
    }
  })

  test('sends peer-check.sh to each peer, over one ssh', { options: { peers: 'laptop' } }, async ($, on) => {
    const { calls } = host(on)
    await $.session.start(start)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })
    const argv = calls.find(call => call[3] === 'peer-check')
    expect(argv?.slice(0, 2)).toEqual(['bash', '-c'])
    expect(argv?.at(4)).toMatch(/\/hooks\/peer-check\.sh$/)
    expect(argv?.filter(word => word === 'ssh')).toEqual(['ssh'])
    expect(argv?.slice(-2)).toEqual(['laptop', 'bash -c "$(cat)" peer-check'])
    await ui.unmount()
  })

  test('/handoff with no peers set asks for some, running nothing', async ($, on) => {
    const { calls } = host(on)
    await $.session.start(start)
    const result = await $.command.run({ command: 'handoff', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
    expect(calls).toEqual([])
    expect(result.text).toMatch(/No peers set/)
  })
})

describe('remote control', () => {
  test('asks before it stops the session, and cancel leaves it running', { options: { peers: 'laptop' } }, async ($, on) => {
    const { calls } = host(on)
    await $.session.start(start)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'remote:laptop:def-456' })
    expect(calls.find(call => call[3] === 'remote-control')).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: stopWarning(SESSION) })).toBeDefined()
    await ui.press({ key: 'cancel:laptop:def-456' })
    expect(await ui.find({ key: 'confirm:laptop:def-456' })).toBeUndefined()
    expect(calls.find(call => call[3] === 'remote-control')).toBeUndefined()
    await ui.unmount()
  })

  test('says when stopping it would end what it is doing', () => {
    expect(stopWarning(SESSION)).toBe('This stops Checkout there and resumes it with Remote Control on.')
    expect(stopWarning({ ...SESSION, state: 'busy' })).toMatch(/It's busy: whatever it's doing now stops too\.$/)
  })

  test('runs remote-control.sh on the peer, over one ssh, once confirmed', { options: { peers: 'laptop' } }, async ($, on) => {
    const { calls, toasts } = host(on)
    await $.session.start(start)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'remote:laptop:def-456' })
    await ui.press({ key: 'confirm:laptop:def-456' })
    const argv = calls.find(call => call[3] === 'remote-control')
    expect(argv?.slice(0, 2)).toEqual(['bash', '-c'])
    expect(argv?.at(4)).toMatch(/\/hooks\/remote-control\.sh$/)
    expect(argv?.filter(word => word === 'ssh')).toEqual(['ssh'])
    expect(argv?.slice(-2)).toEqual(['laptop', `bash -c "$(cat)" remote-control 'def-456'`])
    expect(toasts[0]).toMatch(/^Remote Control is on for Checkout/)
    await ui.unmount()
  })

  test('a refusal there is toasted in its own words', { options: { peers: 'laptop' } }, async ($, on) => {
    const { toasts } = host(on, 1, "[error] it's still running on laptop after being stopped")
    await $.session.start(start)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'remote:laptop:def-456' })
    await ui.press({ key: 'confirm:laptop:def-456' })
    expect(toasts[0]).toBe("Couldn't turn on Remote Control: it's still running on laptop after being stopped")
    await ui.unmount()
  })
})

describe('teleport', () => {
  test('copies the transcript, then opens a new session here with the briefing in its box', { options: { peers: 'laptop' } }, async ($, on) => {
    const { calls, toasts } = host(on)
    await $.session.start(start)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'teleport:laptop:def-456' })
    const [copy, open] = calls.filter(call => call[0] === 'sh')
    expect(copy?.slice(3)).toEqual(['import', 'laptop', TRANSCRIPT, 'def-456', '/home/sam/shop'])
    const link = new URL(open?.at(-1) ?? '')
    expect(link.protocol + link.host + link.pathname).toBe('claude:code/new')
    expect(link.searchParams.get('folder')).toBe('/home/me/shop')
    expect(link.searchParams.get('q')).toBe(briefing('laptop', SESSION, '/home/me/.claude/handoff/imports/def-456.jsonl', '/home/me/shop'))
    expect(toasts[0]).toMatch(/^A new session is open/)
    await ui.unmount()
  })

  test('the briefing points at the copy, the git work there and the stop, and asks first', () => {
    const text = briefing('laptop', SESSION, '/home/me/imports/def-456.jsonl', '/home/me/shop')
    expect(text).toContain('copied to /home/me/imports/def-456.jsonl')
    expect(text).toContain("`ssh laptop git -C '/home/sam/shop' status -sb`")
    expect(text).toContain("git fetch laptop:'/home/sam/shop' <branch>")
    expect(text).toContain('Only stop it once I say so.')
  })
})

describe('parseSessions', () => {
  test('reads claude agents --json, and nothing from anything else', () => {
    expect(parseSessions(AGENTS)).toEqual([SESSION])
    expect(parseSessions('zsh: command not found: claude')).toEqual([])
    const odd = (fields: object) => JSON.stringify([{ ...JSON.parse(AGENTS)[0], ...fields }])
    expect(parseSessions(odd({ sessionId: '../../evil' }))).toEqual([])
    expect(parseSessions(odd({ cwd: '/home/sam/../../etc' }))).toEqual([])
    expect(parseSessions(odd({ transcript: '/etc/passwd' }))).toEqual([])
    expect(parseSessions(odd({ name: 'Check`rm -rf ~`\nout' }))[0]?.name).toBe('Checkrm -rf ~out')
  })
})
