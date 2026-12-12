import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Item, Peer, Run } from '../types'
import { pieces } from './ui'

const PANE = 'handoff'
const TITLE = 'Handoff'
const SCRIPT_EXIT_UNREACHABLE = 3
/** Long enough to push a few repos and a large transcript over a slow link. */
const TIMEOUT_MS = 10 * 60 * 1000
/** The script's own ssh options for a peer check, so a peer that answers here answers there. */
const SSH_CHECK = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5']

const CLOUD_PROMPT =
  "I'm handing this session off to another machine, but none of my handoff peers answered over ssh. " +
  'Continue this session in the cloud so I can pick it up from there; commit what needs committing first.'

// Bump a shape tag when its type changes: it declines what an older version stored.
const peersAtom = atom({ plugin: 'handoff', key: 'peers' } as const, [], { shape: 'peers-1' })
const runAtom = atom({ plugin: 'handoff', key: 'run' } as const, null, { shape: 'run-2' })
const checkedAtom = atom({ plugin: 'handoff', key: 'checkedAt' } as const, null)

/** Peers from `/handoff <peer> --dry-run` or the setting; the script picks the first that answers and isn't this machine. */
export function parseArgs(args: string, configured: string): { peers: string[]; isDryRun: boolean } {
  const words = args.split(/\s+/).filter(Boolean)
  const named = words.filter(word => !word.startsWith('--'))
  const peers = named.length ? named : configured.split(/[\s,]+/).filter(Boolean)
  return { peers, isDryRun: words.includes('--dry-run') }
}

/** The script's output, parted into the lines to read, the things that move (`@ok<tab>name<tab>detail`) and why it stopped. */
export function parseOutput(output: string): { text: string; items: Item[]; errors: string[] } {
  const items: Item[] = []
  const lines: string[] = []
  for (const line of output.split('\n')) {
    const [, state, name = '', detail = ''] = /^@(ok|warn|fail)\t([^\t]*)\t(.*)$/.exec(line) ?? []
    if (state) items.push({ state: state as Item['state'], name, detail })
    else if (line.trim()) lines.push(line)
  }
  const errors = lines.flatMap(line => /^\[(?:error|unreachable)\] (.*)$/.exec(line)?.[1] ?? [])
  return { text: lines.join('\n'), items, errors }
}

// Module variables start over on a reload; session.start runs again then.
/** Peers from the setting. */
let configured: string[] = []
let surface = ''
let checking: Promise<void> | null = null
let isRunning = false

/** Asks each peer for its hostname, in parallel, as the script will. One check at a time; a second ask joins the first. */
function checkPeers($: EngineInterface): Promise<void> {
  return (checking ??= (async () => {
    await update($, peersAtom, () => configured.map((name): Peer => ({ name, status: 'checking', host: null })))
    const hostname = (argv: string[]) =>
      $.process.run(argv, { timeoutMs: 10_000 }).then(
        answer => (answer.exitCode === 0 ? answer.stdout.trim() : ''),
        () => '',
      )
    const [self, hosts] = await Promise.all([hostname(['hostname']), Promise.all(configured.map(name => hostname([...SSH_CHECK, name, 'hostname'])))])
    const peers = configured.map((name, at): Peer => {
      const host = hosts[at] ?? ''
      if (!host) return { name, status: 'unreachable', host: null }
      return { name, status: host === self ? 'self' : 'ready', host }
    })
    const now = await $.clock.now()
    await Promise.all([update($, peersAtom, () => peers), update($, checkedAtom, () => now)])
  })().finally(() => {
    checking = null
  }))
}

/** Runs the script, keeping its progress and output in the pane, and answers with what the command says. */
async function handOff($: EngineInterface, peers: string[], isDryRun: boolean): Promise<{ text: string; context?: string[]; isRefused?: true }> {
  if (isRunning) return { text: 'A handoff is already running.', isRefused: true }
  const [id, info, cwd] = await Promise.all([$.session.id(), $.session.info(), $.session.root()])
  if (!info.transcriptPath) return { text: "This session keeps no transcript on this machine, so there's nothing to hand off.", isRefused: true }

  isRunning = true
  const record = (status: Run['status'], items: Item[] = [], errors: string[] = []) =>
    update($, runAtom, () => ({ peers, isDryRun, status, items, errors }))
  await record('running')
  $.ui.status(`${isDryRun ? 'Previewing a handoff' : 'Handing off'} to ${peers.join(' or ')}…`)
  const result = await $.process
    .run(['bash', `${$.plugin.root}/hooks/handoff.sh`, id, info.transcriptPath, cwd, ...peers, ...(isDryRun ? ['--dry-run'] : [])], {
      timeoutMs: TIMEOUT_MS,
    })
    .finally(() => {
      isRunning = false
      $.ui.status(undefined)
    })
  const { text: output, items, errors } = parseOutput(`${result.stdout}\n${result.stderr}`)

  if (result.exitCode === SCRIPT_EXIT_UNREACHABLE) {
    await record('unreachable', items, errors)
    // The cloud keeps it going with both machines asleep. Only the desktop app can move a session there.
    if (surface === 'desktop' && !isDryRun) {
      // After this hook returns: a submit inside it would wait on the turn it holds.
      void $.clock.sleep(0).then(() => $.prompt.submit({ text: CLOUD_PROMPT }))
      return { text: `${output}\nAsking Claude to continue it in the cloud instead.` }
    }
    return { text: `${output}\nWake one up and try again, or open this session in the Claude app and use Continue in cloud.` }
  }
  if (result.exitCode !== 0) {
    await record('failed', items, errors)
    return { text: `The handoff stopped partway:\n${output}` }
  }
  await record('done', items, errors)
  if (isDryRun) return { text: output }

  $.ui.toast('Handed off. Carry on over there.')
  return {
    text: output,
    context: ['This session was handed off to another machine and continues there. Further turns here fork it; say so if asked to carry on here.'],
  }
}

export const register: Register = (on, options) => {
  configured = parseArgs('', String(options.peers ?? '')).peers

  on('session.start', async ($, e, next) => {
    surface = e.surface ?? ''
    await $.command.register({
      name: 'handoff',
      description: 'Move this session, its git work and its whole conversation to another machine over ssh',
      argumentHint: '[peer] [--dry-run]',
    })
    // With no peers set there is nothing to show, so it stays out of the way.
    if (configured.length > 0) {
      void $.ui.open({ id: PANE, title: TITLE })
      void checkPeers($)
    }
    return next(e)
  })

  on('command.run', { command: 'handoff' }, async ($, e) => {
    const { peers, isDryRun } = parseArgs(e.args, configured.join(','))
    if (!peers.length) return { text: 'No peers set. Name one (/handoff laptop) or list your ssh host aliases in the handoff settings.' }
    // Bare, it opens the pane to pick a peer there; where no surface draws one, it hands off as named.
    if (!e.args.trim()) {
      // It may be open behind another tab, which only focus brings forward.
      const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE, focus: true })
      if (isPlaced) {
        void checkPeers($)
        return { text: 'Pick a machine in the Handoff pane.' }
      }
    }
    return handOff($, peers, isDryRun)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Button, Text } = elements
    const { actions, block, header } = pieces(elements, e.surface)
    const [peers, run, checkedAt] = await Promise.all([read($, peersAtom), read($, runAtom), read($, checkedAtom)])
    const target = run?.peers.join(' or ') ?? ''
    const isBusy = run?.status === 'running'
    const start = async (names: string[], isDryRun: boolean) => {
      const { text, isRefused } = await handOff($, names, isDryRun)
      // Refused before it started, so the pane has nothing to show for it.
      if (isRefused) $.ui.toast(text)
    }

    const line = ([mark, color]: readonly [string, string, ...string[]], name: string, detail: string, action: Parameters<typeof actions>[0] = []) => (
      <Box justifyContent="space-between" alignItems="center" columnGap="sm">
        <Box columnGap="sm" flexShrink={1}>
          <Text color={color}>{mark}</Text>
          <Box flexDirection="column" flexShrink={1}>
            <Text weight="medium" wrap="truncate">
              {name}
            </Text>
            {/* Whole, not cut short: for a parked repo this is where its work went. */}
            <Text dimColor size="caption">
              {detail}
            </Text>
          </Box>
        </Box>
        {actions(action)}
      </Box>
    )

    const peerMarks = {
      checking: ['○', 'inactive', 'Checking…'],
      ready: ['●', 'success', 'Ready'],
      self: ['●', 'inactive', 'This machine'],
      unreachable: ['○', 'inactive', 'No answer'],
    } as const
    const itemMarks = { ok: ['✓', 'success'], warn: ['!', 'warning'], fail: ['✗', 'error'] } as const

    const others = peers.filter(peer => peer.status !== 'self')
    const ready = others.filter(peer => peer.status === 'ready').length
    const isMoved = run?.status === 'done' && !run.isDryRun
    const title = isBusy ? (run.isDryRun ? 'Checking what moves…' : `Handing off to ${target}…`) : isMoved ? `Handed off to ${target}` : 'Hand off this session'

    return (
      <Box flexDirection="column">
        {header(title, checkedAt !== null && `${ready} of ${others.length} ${others.length === 1 ? 'machine' : 'machines'} ready`, [
          { key: 'refresh', icon: 'refresh', label: 'Check the machines again', word: 'refresh', hotkey: 'r', onPress: () => void checkPeers($) },
        ])}
        {peers.length === 0 && <Text dimColor>No machines set. List your ssh host aliases under Peers in the handoff settings.</Text>}
        {peers.length > 0 &&
          block(
            'Machines',
            peers.map(peer => {
              const marks = peerMarks[peer.status]
              const canPreview = peer.status === 'ready' && !isBusy
              return line(marks, peer.name, marks[2], canPreview
                ? [{ key: `preview:${peer.name}`, icon: 'eye', label: 'Preview what moves', word: 'preview', onPress: () => void start([peer.name], true) }]
                : [])
            }),
          )}
        {run && run.items.length > 0 &&
          block(isMoved ? `What moved to ${target}` : `What moves to ${target}`, run.items.map(item => line(itemMarks[item.state], item.name, item.detail)))}
        {run?.errors.map(error => (
          <Box marginTop="md">
            <Text color="error">{`⚠ ${error}`}</Text>
          </Box>
        ))}
        {run?.status === 'done' && run.isDryRun && (
          <Box marginTop="md">
            <Button variant="primary" key="handoff" label={`Hand off to ${target}`} onPress={() => void start(run.peers, false)} />
          </Box>
        )}
        {isMoved && (
          <Box marginTop="md">
            <Text dimColor>{`Carry on there: it's in the Claude app with ↪ before its title. Anything more here forks it.`}</Text>
          </Box>
        )}
      </Box>
    )
  })
}
