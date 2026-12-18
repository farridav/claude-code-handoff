import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Peer, RemoteSession } from '../types'
import { pieces } from './ui'

const PANE = 'handoff'
const TITLE = 'Handoff'
const SSH = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5']

/** A peer's hostname, then its open sessions as JSON with their transcripts, less any whose transcript has been cleared. */
const PEER_CHECK =
  'hostname; PATH=$HOME/.local/bin:$PATH claude agents --json | python3 -c \'' +
  'import glob, json, os, sys; home = os.path.expanduser("~"); ' +
  'print(json.dumps([dict(a, transcript=t[0]) for a in json.load(sys.stdin) ' +
  'for t in [glob.glob(f"{home}/.claude/projects/*/{a.get(\"sessionId\")}.jsonl")] if t]))\''

/**
 * Copies a peer's transcript into ~/.claude/handoff/imports/ and prints where it went, then the same folder here
 * (the path under the home folder) or the home folder when there's none.
 */
const IMPORT =
  'set -e; d="$HOME/.claude/handoff/imports"; mkdir -p "$d"; ' +
  'scp -q -o BatchMode=yes -o ConnectTimeout=5 "$1:$2" "$d/$3.jsonl"; ' +
  'p="$HOME/${4#/*/*/}"; [ -d "$p" ] || p=$HOME; printf "%s\\n%s\\n" "$d/$3.jsonl" "$p"'

/** Opens a link in the Claude app: Windows' own opener under WSL, else the system's. */
const OPEN = 'if command -v powershell.exe >/dev/null; then powershell.exe -NoProfile -Command "Start-Process \'$1\'"; elif command -v open >/dev/null; then open "$1"; else xdg-open "$1"; fi'

// Bump a shape tag when its type changes: it declines what an older version stored.
const peersAtom = atom({ plugin: 'handoff', key: 'peers' } as const, [], { shape: 'peers-3' })
const checkedAtom = atom({ plugin: 'handoff', key: 'checkedAt' } as const, null)
/** The session whose Remote Control is waiting on a second press, as `peer:id`, or null. */
const confirmingAtom = atom({ plugin: 'handoff', key: 'confirming' } as const, null)

/**
 * A peer's `claude agents --json`, as the sessions it lists. Its ids, folders and transcript paths end up in
 * paths and commands here, so a session whose fields don't look as Claude Code writes them is left out.
 */
export function parseSessions(json: string): RemoteSession[] {
  try {
    const agents: unknown = JSON.parse(json)
    if (!Array.isArray(agents)) return []
    const isSound = (agent: Record<string, unknown>) =>
      typeof agent.sessionId === 'string' &&
      /^[\w-]{1,64}$/.test(agent.sessionId) &&
      typeof agent.cwd === 'string' &&
      agent.cwd.startsWith('/') &&
      !agent.cwd.split('/').includes('..') &&
      typeof agent.transcript === 'string' &&
      agent.transcript.endsWith(`/${agent.sessionId}.jsonl`) &&
      agent.transcript.includes('/.claude/projects/') &&
      !agent.transcript.split('/').includes('..')
    return agents.flatMap((agent: Record<string, unknown>) =>
      isSound(agent)
        ? [
            {
              id: String(agent.sessionId),
              // Shown, and quoted in the briefing: one line, nothing that reads as code.
              name: String(agent.name ?? agent.sessionId).replace(/[\p{Cc}\p{Cf}`]/gu, '').slice(0, 120),
              cwd: String(agent.cwd ?? ''),
              state: String(agent.status ?? agent.state ?? ''),
              transcript: String(agent.transcript ?? ''),
            },
          ]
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

/** What pressing Remote Control will do to a session, asked before it's done. Anything but idle may be mid-turn. */
export function stopWarning(session: RemoteSession): string {
  const busy = session.state && session.state !== 'idle' ? ` It's ${session.state}: whatever it's doing now stops too.` : ''
  return `This stops ${session.name} there and resumes it with Remote Control on.${busy}`
}

/** The new session's first prompt: it takes over from the old one, which is still running there. */
export function briefing(peer: string, session: RemoteSession, transcript: string, folder: string): string {
  const there = `ssh ${peer} git -C ${quote(session.cwd)}`
  return [
    `[Teleport] Take over the session "${session.name}", which is running on ${peer} in ${session.cwd}. You're its successor here.`,
    `Its whole conversation is copied to ${transcript} (JSONL, one message per line). Read it from the end back until you know what it was doing, what's decided and what's next.`,
    `Then bring its git work into ${folder}: see where it is with \`${there} status -sb\` and \`${there} log --oneline -5\`, fetch its branch with \`git fetch ${peer}:${quote(session.cwd)} <branch>\`, and apply its uncommitted changes (\`${there} diff --binary HEAD\`, plus untracked files) only onto a clean checkout on the same commit. Ask me before switching branches or touching local changes. If the repo isn't here, say so and suggest where to clone it.`,
    `Check what else the work leans on (env files, local config, credentials, services) and say what's missing.`,
    `Then give me a short recap and the next step, and offer to stop the old session: \`ssh ${peer} claude agents --json\` gives its pid (kill it) or, for a background one, its id (claude stop). Only stop it once I say so.`,
  ].join('\n\n')
}

/** Copies a session's transcript from a peer, then opens a new session here with a briefing in its prompt box, for you to send. */
async function teleport($: EngineInterface, peer: string, session: RemoteSession): Promise<void> {
  if (isRunning) return void $.ui.toast('Already busy with a session.')
  isRunning = true
  $.ui.status(`Copying ${session.name} from ${peer}…`)
  try {
    const copied = await $.process.run(['sh', '-c', IMPORT, 'import', peer, session.transcript, session.id, session.cwd], { timeoutMs: 120_000 })
    const [transcript, folder] = copied.stdout.split('\n')
    if (copied.exitCode !== 0 || !transcript || !folder) {
      return void $.ui.toast(`Couldn't copy its conversation: ${copied.stderr.trim().split('\n').at(-1) || `exit ${copied.exitCode}`}`)
    }
    // encodeURIComponent leaves ' alone, which would end the quoted link in the Windows opener.
    const encode = (value: string) => encodeURIComponent(value).replaceAll("'", '%27')
    const link = `claude://code/new?folder=${encode(folder)}&q=${encode(briefing(peer, session, transcript, folder))}`
    const opened = await $.process.run(['sh', '-c', OPEN, 'open', link], { timeoutMs: 30_000 })
    if (opened.exitCode !== 0) return void $.ui.toast(`Couldn't open a new session: ${opened.stderr.trim() || `exit ${opened.exitCode}`}`)
    $.ui.toast(`A new session is open with the takeover in its prompt box. Send it to take over ${session.name}.`)
  } finally {
    isRunning = false
    $.ui.status(undefined)
  }
}

export const register: Register = (on, options) => {
  configured = String(options.peers ?? '').split(/[\s,]+/).filter(Boolean)

  on('session.start', async ($, e, next) => {
    // A question left open by an earlier session isn't asked again.
    await update($, confirmingAtom, () => null)
    await $.command.register({ name: 'handoff', description: "Open the Handoff pane: your other machines' sessions, to teleport here or turn Remote Control on for" })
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
    const [peers, checkedAt, confirming] = await Promise.all([read($, peersAtom), read($, checkedAtom), read($, confirmingAtom)])
    const ask = (key: string | null) => void update($, confirmingAtom, () => key)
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
              peer.sessions.map(session => {
                const key = `${peer.name}:${session.id}`
                return (
                  <Box flexDirection="column" rowGap="xs">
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
                          key: `teleport:${peer.name}:${session.id}`,
                          icon: 'download',
                          label: 'Teleport: a new session here takes it over',
                          word: 'teleport',
                          onPress: () => void teleport($, peer.name, session),
                        },
                        {
                          key: `remote:${peer.name}:${session.id}`,
                          icon: 'broadcast',
                          label: 'Turn on Remote Control, to carry it on from here',
                          word: 'remote',
                          // It stops the session there, so it asks first.
                          onPress: () => ask(key),
                        },
                      ])}
                    </Box>
                    {confirming === key && (
                      <Box justifyContent="space-between" alignItems="center" columnGap="sm">
                        <Text size="caption" color="error">
                          {stopWarning(session)}
                        </Text>
                        {actions([
                          {
                            key: `confirm:${key}`,
                            icon: 'broadcast',
                            label: 'Stop it and resume it with Remote Control on',
                            word: 'stop and resume',
                            isDanger: true,
                            onPress: () => {
                              ask(null)
                              void remoteControl($, peer.name, session)
                            },
                          },
                          { key: `cancel:${key}`, icon: 'x', label: 'Leave it running', word: 'cancel', onPress: () => ask(null) },
                        ])}
                      </Box>
                    )}
                  </Box>
                )
              })
            ) : (
              <Text dimColor>{quiet[peer.status]}</Text>
            ),
          ),
        )}
      </Box>
    )
  })
}
