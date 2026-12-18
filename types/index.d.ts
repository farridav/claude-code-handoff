/** A session open on a peer, as its `claude agents --json` lists it. */
export type RemoteSession = {
  id: string
  name: string
  cwd: string
  /** `idle`, `blocked` and the like, in its own words. */
  state: string
  /** Where its transcript is on the peer. */
  transcript: string
}

/** A peer from the settings, and whether it answered over ssh. */
export type Peer = {
  /** The ssh host alias, as the settings name it. */
  name: string
  status: 'checking' | 'ready' | 'self' | 'unreachable'
  /** The sessions open there, once it has answered. */
  sessions: RemoteSession[]
}

declare module 'claude-code' {
  interface PluginState {
    handoff: {
      peers: Shaped<Peer[]>
      /** Epoch ms of the last finished peer check, or null before the first. */
      checkedAt: number | null
      /** The session whose Remote Control waits on a second press, as `peer:id`, or null. */
      confirming: string | null
    }
  }
}
