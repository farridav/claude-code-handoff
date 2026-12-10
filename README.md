# claude-code-handoff

Move a Claude Code session to another machine with `/handoff`. The whole conversation and the git work it touched go across over ssh, and it carries on there as a Remote Control session you open from that machine's Claude app, claude.ai/code or `claude attach`. Once it's handed off, this machine can sleep.

- **Whole thread, not a summary.** The transcript is copied, and the session resumes under the same id with a short briefing on what moved.
- **Git work goes too, safely.** For each repo the session worked in, its branch is created or fast-forwarded there, never rewritten. Uncommitted changes are applied only onto a clean checkout on the same commit, and anything that can't go in cleanly is parked in `~/.claude/handoff/inbox/`. Repos are found on the other machine by their `origin`, wherever they live there. One it doesn't have is created from the session's branch, with the same `origin`, at the same place under its home folder.
- **No ssh, no problem.** If no machine answers, the desktop app asks Claude to continue the session in the cloud instead, so it keeps going with both machines asleep.

## Install

```
/plugin install handoff --marketplace farridav/claude-code-handoff
```

Install it on every machine you hand off between. Each needs Claude Code, `git`, `rsync`, `python3` and bash 4 or newer (on a Mac, `brew install bash`), and ssh access to the others without a password prompt (keys, Tailscale SSH or similar).

Then set **Peers** in the mod's settings to your ssh host aliases, such as `desktop, laptop`. The same list works on every machine: each one skips itself.

## Use

```
/handoff            # to the first peer that answers
/handoff laptop     # to that one
/handoff --dry-run  # show what would happen, change nothing
```

Then pick it up on the other machine. It's listed in the Claude app there with a `↪` before its title. Stop using it here: further turns fork it.

## Good to know

- The folders don't have to match. `~/code/shop` here can be `~/src/clients/shop` there: the session's working folder follows its repos, and the resumed session is told where everything is now.
- Claude on the other machine trusts the working folder if it's trusted here (or a folder above it is). It's recorded there as if you'd accepted the prompt. A folder that isn't trusted here stops the handoff before it resumes, and says so.
- Dev servers, watchers and background shells don't move. Restart them on the other side.
- The cloud fallback needs the repo on GitHub, and carries a summary plus the pushed branch rather than the whole thread.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md). `make check test` validates and tests the mod.

## Licence

MIT
