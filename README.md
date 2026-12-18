# handoff

Move a Claude Code session to another machine with `/handoff`. The whole conversation and the git work it touched go across over ssh, and it carries on there as a Remote Control session you open from that machine's Claude app, claude.ai/code or `claude attach`. Once it's handed off, this machine can sleep.

## Overview

The Handoff pane opens when the session starts, once you've set your peers. It lists your machines, checks each one over ssh and shows which are ready. Preview one to see what would move, then hand off to it:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desktop-dark.png">
  <img alt="The Handoff pane with one machine, a laptop, ready, in Claude Code Desktop" src="docs/images/desktop-light.png" width="466">
</picture>

In a terminal the icons are short words. Here the laptop has been previewed:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/terminal-dark.png">
  <img alt="The Handoff pane: three machines, what moves to the laptop, and a Hand off to laptop button, in a terminal" src="docs/images/terminal-light.png" width="520">
</picture>

- **The whole thread, not a summary.** The transcript is copied, and the session resumes under the same id with a short briefing on what moved.
- **Git work goes too, safely.** For each repo the session worked in, its branch is created or fast-forwarded there, never rewritten. Uncommitted changes are applied only onto a clean checkout on the same commit. Anything that can't go in cleanly is parked in `~/.claude/handoff/inbox/`.
- **Repos are found by their `origin`**, wherever they live on the other machine. One it doesn't have is created from the session's branch, with the same `origin`, at the same place under its home folder.
- **Or reach one from here.** The pane lists the sessions open on each machine that answers. Remote Control (the broadcast icon) turns it on for one of them: it's stopped there and resumed in place, under the same name with its whole conversation, as a background session with Remote Control on. Nothing moves. Carry it on from Remote Control in the Claude app, or claude.ai/code.
- **No ssh, no problem.** If no machine answers, the desktop app asks Claude to continue the session in the cloud instead, so it keeps going with both machines asleep.

Each machine, then each thing that moves, has a marker:

| Marker | Meaning |
| --- | --- |
| `●` green | Answered over ssh: ready to preview |
| `●` dim | This machine. One peers list serves every machine, and each skips itself |
| `○` | No answer within 5 seconds: asleep, offline or asking for a password |
| `✓` | Moves as it is, or is already the same there |
| `!` | Needs attention: part of it is parked rather than applied, and the line says where |
| `✗` | Couldn't be sent, so it's still only here |

**Preview** (the eye) changes nothing. The **Hand off to …** button appears once you've seen a preview. If a handoff stops partway, the pane says why. The full output is in the transcript when you run `/handoff <peer>`.

## Commands

```
/handoff            # open the pane and pick a machine there
/handoff laptop     # hand off to that one straight away
/handoff --dry-run  # preview a handoff to the first peer that answers, changing nothing
```

Where no pane can be drawn, a bare `/handoff` goes to the first peer that answers.

Then pick it up on the other machine. It's listed in the Claude app there with a `↪` before its title. Stop using it here: further turns fork it.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `peers` | blank | Your ssh host aliases, comma-separated (`desktop, laptop`), tried in order. The same list works on every machine: each one skips itself |

## Good to know

- The folders don't have to match. `~/code/shop` here can be `~/src/clients/shop` there: the session's working folder follows its repos, and the resumed session is told where everything is now.
- Claude on the other machine trusts the working folder if it's trusted here, or a folder above it is. It's recorded there as if you'd accepted the prompt. A folder that isn't trusted here stops the handoff before it resumes, and says so.
- Dev servers, watchers and background shells don't move. Restart them on the other side.
- The cloud fallback needs the repo on GitHub. It carries a summary plus the pushed branch rather than the whole thread.

## Installation

Install it on every machine you hand off between. At the prompt of a Claude Code session:

```
/plugin install handoff --marketplace farridav/claude-code-handoff
```

Answer `y` to add the marketplace, then pick a scope. From a shell:

```
claude plugin install handoff --marketplace farridav/claude-code-handoff
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins. Choose Add marketplace with `farridav/claude-code-handoff`, then Add plugin.

Then set **Peers** in the mod's settings.

## Requirements

- A Claude Code build where function hooks (mods) are enabled. This API is early access and may change between releases.
- In the desktop app, Claude Code 2.1.345 or newer: on older builds the pane's icons stop it being drawn. A terminal is fine on older ones.
- On every machine: Claude Code, `git`, `rsync`, `python3`, `ssh` and bash 4 or newer (on a Mac, `brew install bash`).
- ssh from each machine to the others without a password prompt: keys, Tailscale SSH or similar. The handoff runs with `BatchMode=yes`, so a prompt counts as no answer.
- macOS or Linux, including WSL. Claude Code running natively on Windows isn't covered.

## Troubleshooting

**A peer shows no answer.** Try `ssh -o BatchMode=yes <peer> hostname` in a terminal. If it asks for a password or a host key, sort that out first, then press Refresh (`r`).

**Every peer shows this machine.** The alias points back here. Check `HostName` for it in `~/.ssh/config`.

**"Claude Code isn't installed on laptop".** The resume looks for `claude` on the `PATH` and in `~/.local/bin`. Install it there, or link it into `~/.local/bin`.

**"This session is already running on laptop".** It was handed off before and is still open there. Stop it there, then hand off again.

**A handed-off session says "Not logged in".** Background sessions use the `claude` CLI's own login. Run `claude` in a terminal on that machine and `/login` once.

**Remote Control says "it runs in a worktree of its own".** Turning it on means removing a background session from the list and resuming it, and removing one also deletes its own worktree. Run `claude attach <id>` there and `/remote-control` instead.

**Something was parked.** Look in `~/.claude/handoff/inbox/<time>/` on the other machine. Each repo has `changes.patch` and `untracked.tar`, and a `README` saying where they came from. The resumed session is told about them and asks before applying them.

## What it hooks

| Event | What the hook does |
| --- | --- |
| `session.start` | Registers `/handoff` and, when peers are set, opens the pane and checks them |
| `command.run` of `handoff` | Bare: opens the pane and checks the peers. With a peer or `--dry-run`: runs the handoff, then tells Claude the session moved, or asks it to continue in the cloud when none answered |
| `ui.render` of the `handoff` `Pane` | Draws the machines with Preview, their open sessions with Remote Control, what moves, and the Hand off button |

## What it calls on `$`

`clock.now`, `clock.sleep`, `command.register`, `plugin.root`, `process.run` (hostname, ssh, bash), `prompt.submit` (the cloud fallback), `session.id`, `session.info`, `session.root`, `state.get`, `state.set`, `ui.open`, `ui.resolve`, `ui.status`, `ui.toast`.

## Commands it runs

All of them run from `hooks/handoff.sh` unless the table says otherwise. Nothing on the machine handing off is changed.

| Command | Where | When |
| --- | --- | --- |
| `hostname`, `ssh <peer> hostname` | Here, from the pane | At session start, on a bare `/handoff` and on Refresh |
| `ssh <peer> hostname; echo $HOME` | Here | First, to find the first peer that answers and isn't this machine |
| `ps`, `claude agents --json` | The peer | To check the session isn't already running there |
| `find`, `git rev-parse`, `git remote get-url` | Both | To find the repos the session worked in, and the same repos on the peer by their `origin` |
| `git status --porcelain`, `git diff --binary HEAD` | Both | To compare each repo's commit and uncommitted changes |
| `git init`, `git remote add origin` | The peer | For a repo it doesn't have yet |
| `git push <peer>:<repo> HEAD:refs/handoff/<branch>` | Here | To send the session's commits, to a ref of their own |
| `git branch`, `git update-ref`, `git merge --ff-only`, `git checkout`, `git apply`, `tar -x` | The peer | To create or fast-forward the branch, switch to it on a clean tree and apply uncommitted work, or park it |
| `rsync --update --backup` | Here to the peer | For the transcript, its subagent and tool-result folder, its file history, and the briefing |
| `python3` | Both | To read whether the folder is trusted here, and record it as trusted there |
| `claude --bg --resume <id> --remote-control` | The peer | To resume the session there |
| `claude agents --json` | The peer, from the pane | To list the sessions open there |
| `bash hooks/remote-control.sh <id>` | The peer, on Remote Control | Sent over ssh rather than run from the peer's own copy |
| `kill`, or `claude stop` and `claude rm` | The peer, on Remote Control | To stop the session: a running one can't have Remote Control switched on from outside. `claude rm` keeps its conversation, and drops the options a background session started with |
| `claude --bg --resume <id> --remote-control` | The peer, on Remote Control | To resume it in place with Remote Control on |

`--dry-run` runs only the reads: the probe, the checks and the comparisons. It shows what each repo would get and the briefing, and pushes, copies and resumes nothing. One ssh connection is shared for the whole run, with its socket in `~/.ssh/handoff/`, readable only by you.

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
| `make test` | `claude plugin test .`: the tests in `tests/`, run against the engine |
| `make typecheck` | `tsc -p .`, once Claude Code has written its API types into `.claude-plugin/types/`, which it does when it loads the mod |
| `make package` | Zips the mod as `dist/handoff-v<version>.plugin` |

CI (`.github/workflows/build.yml`) runs `deps`, `check`, `test` and `package` on every push and pull request to `main`.

- `hooks/register.tsx` is the hooks module: `/handoff`, the pane and the peer check.
- `hooks/ui.tsx` holds the pieces the pane is drawn with: the header, the tinted blocks and the icon buttons.
- `hooks/handoff.sh` does the moving. Try a change to it with `--dry-run` first. Its `@ok`, `@warn` and `@fail` lines are for the pane, and are left out of the text.
- `types/index.d.ts` is the contract for the values kept in `$.state`.

## Releasing

1. Merge pull requests as usual, labelled so they land under the right heading (`feature`/`enhancement`, `fix`/`bugfix`/`bug`, `chore`/`dependencies`/`documentation`). [Release Drafter](https://github.com/release-drafter/release-drafter) keeps a draft of the next release up to date.
2. When you're ready, bump the version in a pull request with `make version VERSION=x.y.z` and merge it. The draft becomes `vx.y.z`, and CI attaches `handoff-vx.y.z.plugin` to it.
3. Publish the draft.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Author

farridav. Released under the [MIT License](LICENSE).
