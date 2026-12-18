import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Peer, RemoteSession } from '../types'
import { pieces } from './ui'

const PANE = 'handoff'
const TITLE = 'Handoff'
const SSH = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5']

/** A peer's hostname, then its open sessions as JSON, less any whose transcript has been cleared, as there's nothing of them to resume. */
const PEER_CHECK =
  'hostname; PATH=$HOME/.local/bin:$PATH claude agents --json | python3 -c \'' +
  'import glob, json, os, sys; home = os.path.expanduser("~"); ' +
  'print(json.dumps([a for a in json.load(sys.stdin) if glob.glob(f"{home}/.claude/projects/*/{a.get(\"sessionId\")}.jsonl")]))\''

// Bump a shape tag when its type changes: it declines what an older version stored.
const peersAtom = atom({ plugin: 'handoff', key: 'peers' } as const, [], { shape: 'peers-3' })
const checkedAtom = atom({ plugin: 'handoff', key: 'checkedAt' } as const, null)

/** A peer's `claude agents --json`, as the sessions it lists. */
export function parseSessions(json: string): RemoteSession[] {
  try {
    const agents: unknown = JSON.parse(json)
    if (!Array.isArray(agents)) return []
    return agents.flatMap((agent: Record<string, unknown>) =>
      typeof agent.sessionId === 'string'
        ? [{ id: agent.sessionId, name: String(agent.name ?? agent.sessionId), cwd: String(agent.cwd ?? ''), state: String(agent.status ?? agent.state ?? '') }]
        : [],
    )
  } catch {
    return []
  }
}

/** One word for a remote shell, whatever it holds. */
const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`

// Module variables start over on a reload; session.start runs again then.
/** Peers from the setting. */
let configured: string[] = []
let checking: Promise<void> | null = null
let isRunning = false

/** Asks each peer, in parallel, for its hostname and open sessions. One check at a time; a second ask joins the first. */
function checkPeers($: EngineInterface): Promise<void> {
  return (checking ??= (async () => {
    await update($, peersAtom, () => configured.map((name): Peer => ({ name, status: 'checking', sessions: [] })))
    const run = (argv: string[]) =>
      $.process.run(argv, { timeoutMs: 15_000 }).then(
        answer => (answer.exitCode === 0 ? answer.stdout : ''),
        () => '',
      )
    const [self, answers] = await Promise.all([run(['hostname']), Promise.all(configured.map(name => run([...SSH, name, PEER_CHECK])))])
    const peers = configured.map((name, at): Peer => {
      const [host = '', ...rest] = (answers[at] ?? '').split('\n')
      if (!host.trim()) return { name, status: 'unreachable', sessions: [] }
      if (host.trim() === self.trim()) return { name, status: 'self', sessions: [] }
      return { name, status: 'ready', sessions: parseSessions(rest.join('\n')) }
    })
    const now = await $.clock.now()
    await Promise.all([update($, peersAtom, () => peers), update($, checkedAtom, () => now)])
  })().finally(() => {
    checking = null
  }))
}

/**
 * Turns Remote Control on for a session on a peer, so it can be carried on from here: remote-control.sh,
 * sent there, stops it and resumes it in place with Remote Control on. Nothing moves.
 */
async function remoteControl($: EngineInterface, peer: string, session: RemoteSession): Promise<void> {
  if (isRunning) return void $.ui.toast('Already turning on Remote Control for a session.')
  isRunning = true
  $.ui.status(`Turning on Remote Control for ${session.name} on ${peer}…`)
  // Sent rather than run from the peer's own copy, which may be older or missing. Read whole before it runs, so nothing in it reads it as input.
  const remote = `bash -c "$(cat)" remote-control ${quote(session.id)}`
  const result = await $.process
    .run(['bash', '-c', 's=$1; shift; exec "$@" < "$s"', 'remote-control', `${$.plugin.root}/hooks/remote-control.sh`, ...SSH, peer, remote], {
      timeoutMs: 60_000,
    })
    .finally(() => {
      isRunning = false
      $.ui.status(undefined)
    })
  if (result.exitCode !== 0) {
    // ssh's own failures (exit 255) come without an [error] line; its last words say why.
    const lines = `${result.stdout}\n${result.stderr}`.split('\n').filter(line => line.trim())
    const reason = lines.find(line => line.startsWith('[error] '))?.slice(8) ?? lines.at(-1) ?? `exit ${result.exitCode}`
    $.ui.toast(`Couldn't turn on Remote Control: ${reason}`)
    return
  }
  $.ui.toast(`Remote Control is on for ${session.name}. Open it from Remote Control in the Claude app, or claude.ai/code.`)
}

export const register: Register = (on, options) => {
  configured = String(options.peers ?? '').split(/[\s,]+/).filter(Boolean)

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'handoff', description: "Open the Handoff pane: your other machines' sessions, to turn Remote Control on for" })
    // With no peers set there is nothing to show, so it stays out of the way.
    if (configured.length > 0) {
      void $.ui.open({ id: PANE, title: TITLE })
      void checkPeers($)
    }
    return next(e)
  })

  on('command.run', { command: 'handoff' }, async $ => {
    if (!configured.length) return { text: 'No peers set. List your ssh host aliases under Peers in the handoff settings.' }
    // It may be open behind another tab, which only focus brings forward.
    await $.ui.open({ id: PANE, title: TITLE, focus: true })
    void checkPeers($)
    return { text: 'Pick a session in the Handoff pane.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text } = elements
    const { actions, block, header } = pieces(elements, e.surface)
    const [peers, checkedAt] = await Promise.all([read($, peersAtom), read($, checkedAtom)])
    const others = peers.filter(peer => peer.status !== 'self')
    const ready = others.filter(peer => peer.status === 'ready').length
    const quiet = { checking: 'Checking…', unreachable: 'No answer over ssh', ready: 'No sessions open', self: '' } as const

    return (
      <Box flexDirection="column">
        {header('Sessions on your machines', checkedAt !== null && `${ready} of ${others.length} ${others.length === 1 ? 'machine' : 'machines'} answered`, [
          { key: 'refresh', icon: 'refresh', label: 'Check the machines again', word: 'refresh', hotkey: 'r', onPress: () => void checkPeers($) },
        ])}
        {configured.length === 0 && <Text dimColor>No machines set. List your ssh host aliases under Peers in the handoff settings.</Text>}
        {others.map(peer =>
          block(
            peer.name,
            peer.status === 'ready' && peer.sessions.length > 0 ? (
              peer.sessions.map(session => (
                <Box justifyContent="space-between" alignItems="center" columnGap="sm">
                  <Box flexDirection="column" flexShrink={1}>
                    <Text weight="medium" wrap="truncate">
                      {session.name}
                    </Text>
                    <Text dimColor size="caption" wrap="truncate">
                      {[session.cwd.replace(/^\/home\/[^/]+|^\/Users\/[^/]+/, '~'), session.state].filter(Boolean).join(' · ')}
                    </Text>
                  </Box>
                  {actions([
                    {
                      key: `remote:${peer.name}:${session.id}`,
                      icon: 'broadcast',
                      label: 'Turn on Remote Control, to carry it on from here',
                      word: 'remote',
                      onPress: () => void remoteControl($, peer.name, session),
                    },
                  ])}
                </Box>
              ))
            ) : (
              <Text dimColor>{quiet[peer.status]}</Text>
            ),
          ),
        )}
      </Box>
    )
  })
}
