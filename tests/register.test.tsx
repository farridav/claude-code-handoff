import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { parseArgs } from '../hooks/register'

const ran = (exitCode: number, stdout: string) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/** Stands in for the engine and handoff.sh, which answers `exitCode`. */
function host(on: On, exitCode: number, stdout = '== Done ==') {
  const calls: string[][] = []
  const prompts: string[] = []
  const toasts: string[] = []
  const clock = mock.clock(on)
  on('process.run', (_, e) => (calls.push([...e.argv]), ran(exitCode, stdout)))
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
