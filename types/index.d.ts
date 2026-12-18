/** A session open on a peer, as its `claude agents --json` lists it. */
export type RemoteSession = {
  id: string
  name: string
  cwd: string
  /** `idle`, `blocked` and the like, in its own words. */
  state: string
}

/** A peer from the settings, and whether it answered over ssh. */
export type Peer = {
  /** The ssh host alias, as the settings name it. */
  name: string
  status: 'checking' | 'ready' | 'self' | 'unreachable'
  /** Its hostname, once it has answered. */
  host: string | null
  /** The sessions open there, once it has answered. */
  sessions: RemoteSession[]
}

/** One thing that moves, or would: the conversation, or a repo. */
export type Item = {
  /** `warn` when part of it is parked rather than applied. */
  state: 'ok' | 'warn' | 'fail'
  name: string
  detail: string
}

/** The latest handoff or preview, as the pane shows it. */
export type Run = {
  /** The peers it tried, in order. */
  peers: string[]
  isDryRun: boolean
  status: 'running' | 'done' | 'failed' | 'unreachable'
  items: Item[]
  /** Why it stopped, in the script's words; empty when it didn't. */
  errors: string[]
  /** The name of the session being teleported here from the peer, or null for a handoff of this one. */
  teleport: string | null
}

declare module 'claude-code' {
  interface PluginState {
    handoff: {
      peers: Shaped<Peer[]>
      run: Shaped<Run | null>
      /** Epoch ms of the last finished peer check, or null before the first. */
      checkedAt: number | null
    }
  }
}
