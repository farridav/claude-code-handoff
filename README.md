# handoff

Carry on a Claude Code session from another machine. The Handoff pane lists the sessions open on your other machines. For each one, either turn Remote Control on, so it stays where it is and you drive it from here, or teleport it, so a new session here takes it over and the other machine can sleep.

## Overview

The Handoff pane opens when the session starts, once you've set your peers. It asks each machine over ssh for the sessions open there: in its Claude app, in a terminal, or in the background. Each one has two actions.

**Teleport** (the download arrow; `teleport` in a terminal) copies its conversation into `~/.claude/handoff/imports/` and opens a new session in this machine's Claude app, in the same folder here, with a takeover briefing in its prompt box. Send it, and the new session:

- reads the old conversation from the end back, until it knows what was happening and what's next;
- brings the git work over (fetching the branch over ssh, and applying uncommitted changes only onto a clean checkout on the same commit), asking before it switches branches or touches local changes;
- says what else is missing here (env files, config, credentials, services), recaps, and offers to stop the old session, once you say so.

It's a real session in the app, not a copy of the old one: it knows what it read, and the old conversation stays there to read again. The briefing is left for you to send, as the app's links don't send prompts themselves.

**Remote Control** (the broadcast icon; `remote` in a terminal) turns it on for that session where it is.

- **It asks first.** Pressing it shows what will happen beside the session, with *Stop and resume* and *Cancel*. A session that isn't idle may be mid-turn, and the question says that turn stops too.
- **Nothing moves.** A running session can't have Remote Control switched on from outside it, so it's stopped and resumed in place, under the same name with its whole conversation, as a background session with Remote Control on.
- **Only what can be resumed is listed.** A session whose transcript has been cleared is left out.
- **It checks before it resumes.** If the session is back by the time it's stopped (the app restarting it), nothing is resumed and the toast says so.

Each machine is a block of its own. One that doesn't answer within 5 seconds (asleep, offline or asking for a password) says so, and this machine is left out: one peers list serves every machine.

## Commands

```
/handoff    # open the pane and check the machines again
```

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `peers` | blank | Your ssh host aliases, comma-separated (`desktop, laptop`). The same list works on every machine: each one skips itself |

## Good to know

- The resumed session is a background one, so it shows in `claude agents` on its machine, and `claude attach <id>` opens it in a terminal there.
- A session that was in the middle of a turn is stopped mid-turn.
- With Remote Control, its machine has to stay awake for you to carry on with it. Teleport it if not.
- A teleported session's folder here is the same path under your home folder. If there's none, it starts in your home folder and says where to clone the repo.

## Installation

Install it on the machine you want to carry on from, or on each machine if you go both ways. At the prompt of a Claude Code session:

```
/plugin install handoff --marketplace farridav/claude-code-handoff
```

Answer `y` to add the marketplace, then pick a scope. From a shell:

```
claude plugin install handoff --marketplace farridav/claude-code-handoff
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins. Choose Add marketplace with `farridav/claude-code-handoff`, then Add plugin.

Then set **Peers** in the mod's settings. The other machines don't need the mod: what runs there is sent over ssh.

## Requirements

- A Claude Code build where function hooks (mods) are enabled. This API is early access and may change between releases.
- In the desktop app, Claude Code 2.1.345 or newer: on older builds the pane's icons stop it being drawn. A terminal is fine on older ones.
- On the other machines: Claude Code, logged in (the resumed session uses its own login), `python3`, `ssh` and bash 4 or newer.
- ssh to them without a password prompt: keys, Tailscale SSH or similar. It runs with `BatchMode=yes`, so a prompt counts as no answer.
- macOS or Linux, including WSL. Claude Code running natively on Windows isn't covered.

## Troubleshooting

**A machine shows no answer.** Try `ssh -o BatchMode=yes <peer> hostname` in a terminal. If it asks for a password or a host key, sort that out first, then press Refresh (`r`).

**A machine is missing from the pane.** Its alias points back here, so it's taken for this machine. Check `HostName` for it in `~/.ssh/config`.

**"it's still running … after being stopped".** Something restarted it: close it there, then try again.

**"it runs in a worktree of its own".** Turning Remote Control on for a background session means removing it from the list and resuming it, and removing one also deletes its own worktree. Run `claude attach <id>` there and `/remote-control` instead.

**The resumed session says "Not logged in".** Run `claude` in a terminal on that machine and `/login` once.

## What it hooks

| Event | What the hook does |
| --- | --- |
| `session.start` | Registers `/handoff` and, when peers are set, opens the pane and checks them |
| `command.run` of `handoff` | Opens the pane and checks the machines again |
| `ui.render` of the `handoff` `Pane` | Draws each machine's sessions with Teleport and Remote Control |

## What it calls on `$`

`clock.now`, `command.register`, `plugin.root`, `process.run` (hostname, ssh, bash), `state.get`, `state.set`, `ui.open`, `ui.resolve`, `ui.status`, `ui.toast`.

## Commands it runs

| Command | Where | When |
| --- | --- | --- |
| `hostname` | Here | On each check, to know which peer is this machine |
| `bash hooks/peer-check.sh` | The peer, on each check | Its name, then `claude agents --json`, less sessions with no transcript (`python3`). Sent over ssh rather than run from a copy there |
| `scp <peer>:<transcript>` | Here, on Teleport | Copies its conversation into `~/.claude/handoff/imports/` |
| `powershell.exe Start-Process`, `open` or `xdg-open` | Here, on Teleport | Opens `claude://code/new?folder=…&q=…`: a new session with the briefing in its box |
| `bash hooks/remote-control.sh <id>` | The peer, on Remote Control | Sent over ssh rather than run from a copy there |
| `kill`, or `claude stop` and `claude rm` | The peer, on Remote Control | To stop the session. `claude rm` keeps its conversation, and drops the options a background session started with |
| `claude --bg --resume <id> --remote-control` | The peer, on Remote Control | To resume it in place with Remote Control on |

Nothing on this machine is changed but the copy in `~/.claude/handoff/imports/`. Teleport changes nothing on the other machine; what the new session does there, it asks you first.

## Developing

Run it from a checkout:

```bash
claude --plugin-dir /path/to/claude-code-handoff
```

Or link the checkout into your mods folder, where Claude Code loads it in every session and reloads it as you save:

```bash
ln -s /path/to/claude-code-handoff ~/.claude/mods/handoff
```

It loads as `handoff@inline`, with settings of its own. Set its peers with `echo '{"peers":"desktop"}' | claude plugin configure handoff@inline --values-stdin`, then start a new session. Disable the published plugin while the link is there (`claude plugin disable handoff@claude-code-handoff`), or both load.

| Command | What it does |
| --- | --- |
| `make deps` | Installs the Claude Code CLI version the checks run on (pinned in the Makefile) |
| `make check` | `claude plugin validate .`: the manifest, the marketplace and the hooks module |
| `make lint` | `shellcheck` on the scripts in `hooks/` and `tests/` |
| `make test` | `claude plugin test .`: the tests in `tests/`, run against the engine, then `tests/peer-check.test.sh` |
| `make typecheck` | `tsc -p .`, once Claude Code has written its API types into `.claude-plugin/types/`, which it does when it loads the mod |
| `make package` | Zips the mod as `dist/handoff-v<version>.plugin` |

CI (`.github/workflows/build.yml`) runs `deps`, `check`, `lint`, `test` and `package` on every push and pull request to `main`.

- `hooks/register.tsx` is the hooks module: `/handoff`, the pane, and sending the scripts below to peers.
- `hooks/ui.tsx` holds the pieces the pane is drawn with: the header, the tinted blocks and the icon buttons.
- `hooks/peer-check.sh` runs on each other machine on every check: its hostname, then its open sessions as JSON.
- `hooks/remote-control.sh` runs on the other machine on Remote Control. Its `[error]` lines become the toast.
- `types/index.d.ts` is the contract for the values kept in `$.state`.

## Releasing

1. Merge pull requests as usual, labelled so they land under the right heading (`feature`/`enhancement`, `fix`/`bugfix`/`bug`, `chore`/`dependencies`/`documentation`). [Release Drafter](https://github.com/release-drafter/release-drafter) keeps a draft of the next release up to date.
2. When you're ready, bump the version in a pull request with `make version VERSION=x.y.z` and merge it. The draft becomes `vx.y.z`, and CI attaches `handoff-vx.y.z.plugin` to it.
3. Publish the draft.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Author

farridav. Released under the [MIT License](LICENSE).
