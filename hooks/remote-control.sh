#!/usr/bin/env bash
# Turn Remote Control on for a session running on this machine, so it can be carried on from
# another one: stop it, then resume it in place as a background session with Remote Control on.
# Nothing moves. A running process can't have Remote Control switched on from outside it.
#
#   remote-control.sh SESSION_ID
set -euo pipefail
export PATH=$HOME/.local/bin:$PATH

die(){ printf '[error] %s\n' "$*" >&2; exit 1; }
[ $# -eq 1 ] || die "usage: remote-control.sh SESSION_ID"
SID=$1
listed(){ claude agents --json 2>/dev/null | python3 -c '
import json, sys
for a in json.load(sys.stdin):
    if a.get("sessionId") == sys.argv[1]:
        print("\t".join(str(a.get(k) or "-") for k in ("kind", "pid", "id", "cwd", "name")))
' "$SID"; }

IFS=$'\t' read -r kind pid bg cwd name < <(listed) || die "it isn't running on $(hostname) any more"
[ -d "$cwd" ] || die "its folder $cwd is gone"

if [ "$kind" = background ]; then
  # A background session keeps the options it started with, so it's removed from the list (its conversation
  # is kept) to resume with Remote Control. Removing it also deletes a worktree of its own, so not those.
  [ "$(git -C "$cwd" rev-parse --path-format=absolute --git-dir 2>/dev/null)" = "$(git -C "$cwd" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" ] ||
    die "it runs in a worktree of its own; run claude attach $bg there and /remote-control instead"
  claude stop "$bg" >/dev/null 2>&1 || true
  claude rm "$bg" >/dev/null 2>&1 || true
elif [ "$pid" != - ]; then kill "$pid" 2>/dev/null || true; fi
if [ "$pid" != - ]; then
  for _ in {1..20}; do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
fi
# Anything that brings it straight back (the app restarting it) would share the transcript with the resumed one.
sleep 1
[ -z "$(listed)" ] || die "it's still running on $(hostname) after being stopped; close it there, then try again"

cd "$cwd"
claude --bg --resume "$SID" --name "$name" --remote-control "$name" >/dev/null
printf '[ok] %s is running on %s with Remote Control on\n' "$name" "$(hostname)"
