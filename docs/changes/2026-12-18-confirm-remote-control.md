# Remote Control asks before it stops a session

- Pressing Remote Control no longer acts straight away. It opens a line under the session saying it will be stopped and resumed, with **Stop and resume** and **Cancel**.
- When the session isn't idle, the line says so: stopping it ends whatever it's doing.
- Only one question is open at a time, and a new Claude Code session starts with none.

Refusing busy sessions outright was the other option. It was left out because `claude agents --json` names states in its own words, so there's no reliable list of "busy" ones, and sometimes stopping a stuck session is the point.

| File | Change | Reason |
| --- | --- | --- |
| `hooks/register.tsx` | A `confirming` atom, the question row and `stopWarning` | A stop that ends a turn deserves a second press |
| `hooks/ui.tsx` | An `x` icon | For Cancel |
| `types/index.d.ts` | `confirming` in the plugin state | Typed state |
| `tests/register.test.tsx` | The question, Cancel, the busy wording; the existing tests confirm first | Keeps it checked |
| `README.md` | Says it asks first | |
