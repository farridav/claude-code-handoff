# A pane for handoff

- A pane opens with the session when peers are set, as the other mods’ do: your machines, what would move, then one button to move it.
- Handing off needs a preview first, so the button always says where it goes.
- `handoff.sh` prints a line for each thing that moves, which the pane lists and the text output leaves out.

The same redesign in the other mods: [ports](https://github.com/farridav/claude-code-ports/blob/main/docs/changes/2026-12-12-tinted-panes.md), [pull-requests](https://github.com/farridav/claude-code-pull-requests/blob/main/docs/changes/2026-12-12-tinted-panes.md), [multi-repo](https://github.com/farridav/claude-code-recursive-git/blob/main/docs/changes/2026-12-12-tinted-panes.md).

```mermaid
flowchart LR
  open["Session starts, or /handoff"] --> check["Check each machine over ssh"]
  check --> machines["Machines: ready, no answer, this machine"]
  machines -->|Preview| dry["handoff.sh --dry-run"]
  dry --> list["What moves, read from its @ok, @warn and @fail lines"]
  list -->|Hand off to laptop| run["handoff.sh"]
  run --> done["What moved"]
  named["/handoff laptop"] --> run
```

| File | Change | Reason |
| --- | --- | --- |
| `hooks/ui.tsx` | New: the header, tinted blocks and actions | An action is an icon with a tooltip on the desktop and a word in a terminal, decided in one place |
| `hooks/register.tsx` | Draws the pane, checks the machines and keeps the latest run | The command had no interface |
| `hooks/handoff.sh` | Adds `@ok`, `@warn` and `@fail` lines, and the conversation’s size | The pane reads these rather than the words meant for people |
| `types/index.d.ts` | New: the values the pane keeps | Typed state |
| `tests/register.test.tsx` | Covers the machines, a preview and the handoff after it | Keeps the behaviour above checked |
| `CONTRIBUTING.md` | Rewrites the pane style | So the four panes stay alike |
| `Makefile` | Claude Code 2.1.345, TypeScript 5.9 | Older builds refuse an icon in a button; TypeScript 5.6 gives up on the API types |
| `README.md`, `docs/images/` | Describes the new pane, with fresh screenshots | The old ones showed the old pane |

## Duplication noticed, not acted on

- `hooks/ui.tsx` is copied into each of the four repos, differing in its icons and in whether a block folds. They publish separately, so sharing it would need a package and a build step.
