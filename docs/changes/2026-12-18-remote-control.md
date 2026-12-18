# Teleport or Remote Control for a session on another machine

- Teleport on a remote session copies its transcript here and opens `claude://code/new?folder=…&q=<briefing>`: a new session in this machine's Claude app, with a takeover briefing in its box for you to send. The new session reads the old conversation, brings the git work over itself, asking first, and offers to stop the old one. It's a real app session, which a resumed transcript never was, and the other machine can then sleep.

- The mod no longer moves sessions. `hooks/handoff.sh`, Preview, the Hand off button, `/handoff <peer>` and the cloud fallback are gone: turning Remote Control on for a session where it is gives the same reach with nothing moved, and the desktop app already has a Remote Control toggle for its own sessions. What's lost: the other machine can't sleep while you carry on.
- `/handoff` now only opens the pane. Each machine is a block of its sessions, from one ssh per check (hostname and sessions together).
- The pane lists the sessions open on each machine that answers, from `claude agents --json` there, less any whose transcript has been cleared.
- Remote Control on one turns it on there, so it can be carried on from here: `hooks/remote-control.sh` is sent over ssh, stops the session and resumes it in place with `claude --bg --resume <id> --remote-control`, under the same name. Nothing moves.
- A running process can't have Remote Control switched on from outside, so it's stopped first: `kill` for an app or terminal session, `claude stop` then `claude rm` for a background one, as it otherwise keeps the options it started with and the resume starts a copy. `claude rm` keeps the conversation, but also deletes a background session's own worktree, so those are refused.
- If the session is still listed after being stopped (an app restarting it), nothing is resumed.

Teleporting a session here (moving its transcript and git work, then resuming it locally) was built first and worked, but a session resumed that way joins the Claude app only through Remote Control. Adopting it as one of the app's own sessions means writing to the app's private session store and restarting the app, which this mod dropped once already. Turning Remote Control on where the session already is gives the same reach with nothing moved.

Verified on the desktop with throwaway sessions, using the mod's exact command: an interactive `claude` in tmux, and a background one. Each came back as a background session under the same id and name, with its conversation and Remote Control active. A session the desktop app runs was taken the same way earlier (by teleport) without the app restarting it.

```mermaid
sequenceDiagram
  participant P as Pane (here)
  participant D as Desktop
  P->>D: claude agents --json
  D-->>P: open sessions
  P->>D: Remote Control: remote-control.sh <id>
  D->>D: stop it, check it stayed stopped
  D->>D: claude --bg --resume <id> --remote-control
  P-->>P: toast: open it from Remote Control
```

| File | Change | Reason |
| --- | --- | --- |
| `hooks/handoff.sh` | Removed | The new session does the git work itself, in the open |
| `hooks/register.tsx` | Teleport: copy, then the link with the briefing | A native session with one click and Enter |
| `hooks/register.tsx` | Rewritten round the sessions: the handoff, its run state and the cloud prompt are gone | Most of the file was the handoff |
| `docs/images/` | Removed | They showed the handoff; new screenshots to come |
| `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, manifests | Describe Remote Control only | |
| `hooks/remote-control.sh` | New: stop, check, resume in place with Remote Control | The one supported way to reach a running session from another machine |
| `hooks/ui.tsx` | A broadcast icon | For the action |
| `types/index.d.ts` | `RemoteSession`, `Peer.sessions`; `Item`, `Run` and the unused `Peer.host` gone | Typed state |
| `tests/register.test.tsx` | Rewritten: the list, the action's command line, a refusal, `parseSessions` | Keeps it checked |

Noticed, not acted on:

- The mod and repo are still called handoff, though nothing is handed off now.

- The action has no confirmation, and works on a session mid-turn, which stops that turn.
- Not checked: what the desktop app shows for one of its sessions once it has been stopped and resumed as a background session.
