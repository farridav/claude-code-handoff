import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { parseSessions } from '../hooks/register'

const AGENTS = JSON.stringify([{ pid: 42, cwd: '/home/sam/shop', kind: 'interactive', sessionId: 'def-456', name: 'Checkout', status: 'idle' }])

const ran = (exitCode: number, stdout: string) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/**
 * Stands in for the engine and the peers: this machine is `desktop`, `laptop` answers with one session open,
 * `desktop` answers as this machine, and `nas` is asleep. remote-control.sh answers `exitCode`.
 */
function host(on: On, exitCode = 0, stdout = '[ok] Checkout is running on laptop with Remote Control on') {
  const calls: string[][] = []
  const toasts: string[] = []
  mock.clock(on)
  on('process.run', (_, e) => {
    calls.push([...e.argv])
    if (e.argv[0] === 'hostname') return ran(0, 'desktop\n')
    if (e.argv[0] === 'ssh') {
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

  test('/handoff with no peers set asks for some, running nothing', async ($, on) => {
    const { calls } = host(on)
    await $.session.start(start)
    const result = await $.command.run({ command: 'handoff', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
    expect(calls).toEqual([])
    expect(result.text).toMatch(/No peers set/)
  })
})

describe('remote control', () => {
  test('runs remote-control.sh on the peer, over one ssh', { options: { peers: 'laptop' } }, async ($, on) => {
    const { calls, toasts } = host(on)
    await $.session.start(start)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'remote:laptop:def-456' })
    const argv = calls.find(call => call[0] === 'bash')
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
