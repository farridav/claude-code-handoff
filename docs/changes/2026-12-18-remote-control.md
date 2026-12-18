# Remote Control for a session on another machine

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
| `hooks/remote-control.sh` | New: stop, check, resume in place with Remote Control | The one supported way to reach a running session from another machine |
| `hooks/register.tsx` | Lists each ready peer's sessions; the Remote Control action runs the script there | A click per session |
| `hooks/ui.tsx` | A broadcast icon | For the action |
| `types/index.d.ts` | `RemoteSession`, `Peer.sessions` | Typed state |
| `tests/register.test.tsx` | The list, the action's command line, a refusal, `parseSessions` | Keeps it checked |
| `README.md` | The action, its commands, and linking the checkout into `~/.claude/mods/` | Was `~/.claude/skills/`, and said a linked mod had no settings |

Noticed, not acted on:

- The action has no confirmation, and works on a session mid-turn, which stops that turn.
- Not checked: what the desktop app shows for one of its sessions once it has been stopped and resumed as a background session.
