import type { Register } from 'claude-code'

const SCRIPT_EXIT_UNREACHABLE = 3
/** Long enough to push a few repos and a large transcript over a slow link. */
const TIMEOUT_MS = 10 * 60 * 1000

const CLOUD_PROMPT =
  "I'm handing this session off to another machine, but none of my handoff peers answered over ssh. " +
  'Continue this session in the cloud so I can pick it up from there; commit what needs committing first.'

/** Peers from `/handoff <peer> --dry-run` or the setting; the script picks the first that answers and isn't this machine. */
export function parseArgs(args: string, configured: string): { peers: string[]; isDryRun: boolean } {
  const words = args.split(/\s+/).filter(Boolean)
  const named = words.filter(word => !word.startsWith('--'))
  const peers = named.length ? named : configured.split(/[\s,]+/).filter(Boolean)
  return { peers, isDryRun: words.includes('--dry-run') }
}

export const register: Register = (on, options) => {
  // Module variables start over on a reload; session.start runs again then.
  let surface = ''

  on('session.start', async ($, e, next) => {
    surface = e.surface ?? ''
    await $.command.register({
      name: 'handoff',
      description: 'Move this session, its git work and its whole conversation to another machine over ssh',
      argumentHint: '[peer] [--dry-run]',
    })
    return next(e)
  })

  on('command.run', { command: 'handoff' }, async ($, e) => {
    const { peers, isDryRun } = parseArgs(e.args, String(options.peers ?? ''))
    if (!peers.length) return { text: 'No peers set. Name one (/handoff laptop) or list your ssh host aliases in the handoff settings.' }

    const [id, info, cwd] = await Promise.all([$.session.id(), $.session.info(), $.session.root()])
    if (!info.transcriptPath) return { text: "This session keeps no transcript on this machine, so there's nothing to hand off." }

    $.ui.status(`Handing off to ${peers.join(' or ')}…`)
    const result = await $.process
      .run(['bash', `${$.plugin.root}/hooks/handoff.sh`, id, info.transcriptPath, cwd, ...peers, ...(isDryRun ? ['--dry-run'] : [])], {
        timeoutMs: TIMEOUT_MS,
      })
      .finally(() => $.ui.status(undefined))
    const output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n')

    if (result.exitCode === SCRIPT_EXIT_UNREACHABLE) {
      // The cloud keeps it going with both machines asleep. Only the desktop app can move a session there.
      if (surface === 'desktop') {
        // After this hook returns: a submit inside it would wait on the turn it holds.
        void $.clock.sleep(0).then(() => $.prompt.submit({ text: CLOUD_PROMPT }))
        return { text: `${output}\nAsking Claude to continue it in the cloud instead.` }
      }
      return { text: `${output}\nWake one up and try again, or open this session in the Claude app and use Continue in cloud.` }
    }
    if (result.exitCode !== 0) return { text: `The handoff stopped partway:\n${output}` }
    if (isDryRun) return { text: output }

    $.ui.toast('Handed off. Carry on over there.')
    return {
      text: output,
      context: ['This session was handed off to another machine and continues there. Further turns here fork it; say so if asked to carry on here.'],
    }
  })
}
