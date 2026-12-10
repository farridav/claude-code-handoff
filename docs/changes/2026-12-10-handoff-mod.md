# The handoff mod

- `/handoff` moves a session to another machine over ssh: git work first, then the whole transcript, then `claude --bg --resume <id> --remote-control` there, so it shows in that machine's Claude app and this one can sleep.
- With no peer answering, the desktop app asks Claude to continue in the cloud instead.
- It replaces `~/.claude/skills/handoff`. Gone: the hostname `case`, the hardcoded Windows user folder, `app_session.py` (editing the app's private session store and restarting it), tmux mode and the `briefing_hook.py` SessionStart hook. The briefing is now the resumed session's first prompt.
- New: peers come from a `peers` setting (ssh aliases; each machine skips itself). Repos are found on the peer by `origin`, wherever they live, and the working folder follows them, so the two machines' folder layouts needn't match. A repo missing on the peer is created there from the session's branch. The peer trusts the working folder when this machine trusts it.

Verified end to end with a throwaway repo at `~/workspace/opensource/hs-smoke` here and `~/tmp-handoff/projects/smoke` on the laptop, with `origin` spelt as ssh here and https there. The laptop copy was found and fast-forwarded, the uncommitted change applied, trust copied, the transcript moved, and the session resumed there with Remote Control on and the briefing as its first prompt. The cloud fallback is covered by tests only.

```mermaid
sequenceDiagram
  participant U as You (/handoff)
  participant M as Mod (register.tsx)
  participant S as handoff.sh
  participant P as Peer over ssh
  U->>M: /handoff [peer]
  M->>S: session id, transcript, cwd, peers
  S->>P: first peer that answers and isn't this machine
  alt none answers
    S-->>M: exit 3
    M-->>U: desktop: asks Claude to continue in the cloud
  else peer found
    S->>P: git push to refs/handoff/<branch>, apply safely or park
    S->>P: rsync transcript and file history (last), trust the folder
    S->>P: claude --bg --resume <id> --remote-control "↪ title" "<briefing>"
    S-->>M: exit 0
    M-->>U: output, toast, note to Claude that it moved
  end
```

| File | Change | Reason |
| --- | --- | --- |
| `hooks/handoff.sh` | Ported from the skill; peers as args, repos located by `origin`, working folder mapped from them, missing repos created, trust copied, resume with `--bg --remote-control` | Portable, works in the desktop app with no app internals, nothing stranded on a sleeping machine |
| `hooks/register.tsx` | `/handoff [peer] [--dry-run]`; cloud fallback on exit 3 | The command runs between turns, so the transcript is complete when copied |
| `tests/register.test.tsx` | Arg parsing, success, both fallbacks, failure, no peers | The command's wiring, with the script faked |
| `.claude-plugin/*`, `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, `.github/`, `Makefile` | Adapted from claude-code-ports | Same layout and release flow as the other mods |

Noticed, not acted on:

- `Makefile`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` and `.github/` are near-identical across the four mod repos. A template repo would stop them drifting.
- The script needs bash 4 for its associative arrays, which a stock Mac lacks. Dropping them for plain loops would make it run on bash 3.2.
- The review suggested moving the missing-repo `git init` into `handoff_repo`, batching the three transcript rsyncs, and checking folder trust before anything moves rather than grepping the resume's error (rarer now trust is copied across). All are reasonable; none was worth the churn yet.
- `$.clock.sleep(0)` before `$.prompt.submit` works round the engine refusing a submit inside `command.run`. If the engine gains a way to queue a follow-up prompt from a command, use it.
