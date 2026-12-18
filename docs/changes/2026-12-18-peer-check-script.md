# The peer check is its own script

- The check each peer answers (its hostname, then its open sessions with their transcripts) moved from a one-line string in `hooks/register.tsx` to `hooks/peer-check.sh`. It's sent over ssh and run by bash, as `hooks/remote-control.sh` already was, so it's readable, linted and tested on its own.
- Its output is unchanged on Python 3.12 and later. The old one-liner nested double quotes inside an f-string, which is a syntax error before 3.12, so a peer with Python 3.11 or older showed as "No answer over ssh". It now answers.
- CI runs `make lint` (shellcheck on `hooks/*.sh` and `tests/*.sh`), and `make test` also runs `tests/peer-check.test.sh`, which runs the script against a stand-in `claude` and home folder.

| File | Change | Reason |
| --- | --- | --- |
| `hooks/peer-check.sh` | New | The peer check, out of the TypeScript |
| `hooks/register.tsx` | `onPeer` sends a hooks/ script to a peer; both scripts use it | One way to run a script on a peer |
| `tests/peer-check.test.sh` | New | Checks the script's output |
| `Makefile`, `build.yml` | `lint` target, run in CI | The scripts had no checks |
