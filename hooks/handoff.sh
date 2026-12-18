#!/usr/bin/env bash
# Hand one Claude Code session to another machine over ssh: the git work it touched,
# then its whole transcript, then resume it there as a background session with
# Remote Control on, so it shows up in that machine's Claude app and claude.ai.
#
#   handoff.sh SESSION_ID TRANSCRIPT CWD PEER... [--dry-run] [--teleport=HOST]
#     PEER: ssh host aliases to try in order; the first that answers and isn't this
#     machine gets the session. Exits 3 when none answers.
#     --teleport=HOST: HOST is taking the session from here. Only a peer answering as HOST
#     counts, this machine's own peers are tried too, TRANSCRIPT may be - to find it by id,
#     and the session is stopped here first and removed from here once it resumes there.
#
# Safety: this machine is never modified. On the target, transcripts are rsync'd with
# --update (anything replaced is kept as *.handoff-bak-<ts>); branches are only
# created or fast-forwarded, never rewritten; the checked-out branch is switched only
# on a clean tree; uncommitted work is applied only onto a clean tree sitting exactly
# on the session's commit, otherwise it's parked in ~/.claude/handoff/inbox/<ts>/.
set -euo pipefail

TS="$(date +%Y%m%d-%H%M%S)"
# One ssh connection reused for the whole handoff, its socket somewhere only this user can reach.
mkdir -p -m 700 "$HOME/.ssh/handoff"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=5
          -o ControlMaster=auto -o "ControlPath=$HOME/.ssh/handoff/%C" -o ControlPersist=60)
export GIT_SSH_COMMAND="ssh ${SSH_OPTS[*]}"
RSYNC=(rsync -a -e "ssh ${SSH_OPTS[*]}")

cyan(){ printf '\n== %s ==\n' "$*"; }
ok(){   printf '[ok] %s\n' "$*"; }
die(){  printf '[error] %s\n' "$*" >&2; exit 1; }
q(){ printf '%q' "$1"; }
# item STATE NAME DETAIL: one thing that moves, for the pane to list. STATE is ok, warn or fail. The mod keeps these lines out of the text.
item(){ printf '@%s\t%s\t%s\n' "$1" "$2" "$3"; }
on_peer(){ ssh "${SSH_OPTS[@]}" "$PEER" 'bash -s' <<<"$1"; }   # script on stdin: no quoting games
# Claude Code names a project's transcript folder after its path, every non-alphanumeric a dash.
encode(){ printf '%s' "$1" | sed 's/[^A-Za-z0-9]/-/g'; }

[ $# -ge 4 ] || die "usage: handoff.sh SESSION_ID TRANSCRIPT CWD PEER... [--dry-run]"
SID=$1 TX=$2 CWD=$3; shift 3
DRY="" TELEPORT=""; PEERS=()
for a in "$@"; do
  case $a in --dry-run) DRY=1 ;; --teleport=*) TELEPORT=${a#*=} ;; *) PEERS+=("$a") ;; esac
done
if [ -n "$TELEPORT" ]; then
  if [ "$TX" = - ]; then
    TX=$(ls "$HOME"/.claude/projects/*/"$SID.jsonl" 2>/dev/null | head -1 || true)
    [ -n "$TX" ] || die "there's no conversation left for it on $(hostname): its transcript has been cleared"
  fi
  # The taker's peers name this machine; this machine's own settings name the way back to it.
  PEERS+=($(python3 -c '
import json, os, re
s = json.load(open(os.path.expanduser("~/.claude/settings.json")))
for k, v in s.get("pluginConfigs", {}).items():
    if k.split("@")[0] == "handoff": print(" ".join(re.split(r"[\s,]+", v.get("options", {}).get("peers", ""))))
' 2>/dev/null || true))
fi
[ -f "$TX" ] || die "no transcript at $TX"
# The session's name as the app shows it (its latest rename), else the folder's.
TITLE=$(grep -o '"customTitle":"[^"]*"' "$TX" | tail -1 | cut -d'"' -f4 || true)
TITLE=${TITLE:-${CWD##*/}}

# The first peer that answers and isn't this machine (one peers list can serve every machine).
SELF_HOST=$(hostname); PEER=""
for p in "${PEERS[@]}"; do
  probe=$(ssh "${SSH_OPTS[@]}" "$p" 'hostname; printf %s "$HOME"' 2>/dev/null) || continue
  { read -r h; read -r ph; } <<<"$probe"
  [ "$h" = "$SELF_HOST" ] && continue
  [ -n "$TELEPORT" ] && [ "$h" != "$TELEPORT" ] && continue
  PEER=$p PEER_HOST=$h PEER_HOME=$ph; break
done
[ -n "$PEER" ] || { printf "[unreachable] can't reach %s over ssh\n" "${PEERS[*]}"; exit 3; }

# A path the peer has no better answer for keeps its place under the peer's home.
remap(){ printf '%s' "${1/#$HOME/$PEER_HOME}"; }
STATE="$PEER_HOME/.claude/handoff"

cyan "Handing off \"$TITLE\" to $PEER ($PEER_HOST)${DRY:+  [dry run]}"
# Background sessions don't show their id in ps; claude agents lists them.
case $(on_peer "PATH=\$HOME/.local/bin:\$PATH
  { ps -eo args | grep -e --resume; claude agents --json 2>/dev/null; } | grep -F -- $(q "$SID") | grep -vq grep && echo running
  command -v claude >/dev/null || echo missing") in
  *running*) die "this session is already running on $PEER, stop it there first" ;;
  *missing*) die "Claude Code isn't installed on $PEER" ;;
esac

# Teleporting: stop it here first, so nothing is added to the transcript or the repos once they're read.
BG_ID=""
if [ -n "$TELEPORT" ] && [ -z "$DRY" ]; then
  kind="" pid="" bg=""
  read -r kind pid bg < <(PATH=$HOME/.local/bin:$PATH claude agents --json 2>/dev/null | python3 -c '
import json, sys
for a in json.load(sys.stdin):
    if a.get("sessionId") == sys.argv[1]: print(a.get("kind") or "-", a.get("pid") or "-", a.get("id") or "-")
' "$SID") || true
  if [ "$kind" = background ]; then
    BG_ID=$bg
    PATH=$HOME/.local/bin:$PATH claude stop "$bg" >/dev/null 2>&1 || true
  elif [ "${pid:--}" != - ]; then
    kill "$pid" 2>/dev/null || true
  fi
  if [ "${pid:--}" != - ]; then
    for _ in {1..20}; do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
    kill -0 "$pid" 2>/dev/null && die "couldn't stop it on $SELF_HOST (pid $pid)"
  fi
  # Anything that brings it straight back (the app restarting it) would write to the transcript as it moves.
  sleep 1
  PATH=$HOME/.local/bin:$PATH claude agents --json 2>/dev/null | grep -qF -- "\"$SID\"" &&
    die "it's still running on $SELF_HOST after being stopped; close it there, then take it again"
  [ -n "$kind" ] && ok "stopped it on $SELF_HOST"
fi

# ---------------------------------------------------------------------------
# Repos: the cwd if it's one; in a multi-repo workspace, the repos the transcript
# went into (an absolute path into it, or cd / git -C into it).
# ---------------------------------------------------------------------------
touched_scan='
cwd=$1 tx=$2
[ -d "$cwd" ] || exit 0
if top=$(git -C "$cwd" rev-parse --show-toplevel 2>/dev/null); then echo "$top"; exit 0; fi
find "$cwd" -maxdepth 3 \( -name node_modules -o -name .worktrees \) -prune \
     -o -name .git -print 2>/dev/null | sed "s|/\.git\$||" | while read -r top; do
  base=${top##*/}
  { grep -qsF -e "$top/" -e "$top\"" -e "$top\\" "$tx" ||
    grep -qsE "(cd|-C) ([^ ]*/)?$base([ /;&|\\]|\$)" "$tx"; } && echo "$top"
done | sort -u
'

# The peer's repos under its home, as "path<TAB>origin", so a repo is found wherever it lives there.
index_scan='
find "$HOME" -maxdepth 5 \( -name node_modules -o -name Library -o \( -name ".?*" ! -name .git \) \) -prune \
     -o -name .git -print 2>/dev/null | while read -r g; do
  top=${g%/.git}; printf "%s\t%s\n" "$top" "$(git -C "$top" remote get-url origin 2>/dev/null)"
done
'
# git@github.com:a/b.git and https://github.com/a/b are the same repo.
norm(){ printf '%s' "$1" | sed -E 's#^[a-z+]+://##; s#^[^@/]*@##; s#:#/#; s#\.git/?$##; s#/$##' | tr '[:upper:]' '[:lower:]'; }

# locate TOP -> where that repo is on the peer: the same place if it has the same origin there, else a
# clone of that origin (one of the same name first), else the same place, to be created.
locate(){
  local top=$1 want here best="" rank=9 p o r
  here=$(remap "$top")
  want=$(norm "$(git -C "$top" remote get-url origin 2>/dev/null || true)")
  if [ -n "$want" ]; then
    while IFS=$'\t' read -r p o; do
      [ -n "$p" ] && [ "$o" = "$want" ] || continue
      if [ "$p" = "$here" ]; then r=0; elif [ "${p##*/}" = "${top##*/}" ]; then r=1; else r=2; fi
      [ $r -lt $rank ] && rank=$r best=$p
    done <<<"$INDEX"
  fi
  printf '%s' "${best:-$here}"
}

# repo_scan TOP... -> "top head branch dirty diffhash" per repo present on that side
repo_scan='
for top in "$@"; do
  git -C "$top" rev-parse --git-dir >/dev/null 2>&1 || continue
  br=$(git -C "$top" symbolic-ref --short -q HEAD || echo -)
  head=$(git -C "$top" rev-parse -q --verify HEAD || echo none)
  printf "%s\t%s\t%s\t%s\t%s\n" "$top" "$head" "$br" "$(git -C "$top" status --porcelain | wc -l)" \
    "$(git -C "$top" diff --binary HEAD 2>/dev/null | sha1sum | cut -c1-12)"
done
'

# apply_script, run on the target. Args: top ref branch shead box has_work dry
# Prints "OK <msg>" / "PARK <msg>" / "INFO <msg>" lines.
apply_script='
top=$1 ref=$2 br=$3 shead=$4 box=$5 work=$6 dry=$7
cd "$top" || exit
run(){ [ -n "$dry" ] && return 0; "$@" || { echo "PARK failed: $*"; exit; }; }
cur=$(git symbolic-ref --short -q HEAD || echo -)
clean=; [ -z "$(git status --porcelain)" ] && clean=1
have=; git cat-file -e "$shead^{commit}" 2>/dev/null && have=1
born=; git rev-parse -q --verify "HEAD^{commit}" >/dev/null 2>&1 && born=1
tip=$shead

if [ -z "$have" ]; then
  echo "INFO commit ${shead:0:8} not here yet, would arrive as $ref"
  kind=INFO; [ -z "$clean" ] && kind=PARK
  [ "$br" != - ] && echo "$kind then: create or fast-forward $br if possible (currently on $cur$([ -n "$clean" ] || echo ", with local changes"))"
  [ "$work" = 1 ] && echo "INFO uncommitted work: applied only if clean and on that commit, else parked"
  exit 0
fi

diverged= nb=$tip
if [ "$br" = - ]; then echo "INFO session was on a detached HEAD, commit kept at $ref"
elif git rev-parse -q --verify "refs/heads/$br" >/dev/null; then
  btip=$(git rev-parse "refs/heads/$br")
  if [ "$btip" = "$tip" ]; then :
  elif git merge-base --is-ancestor "$btip" "$tip"; then
    if [ "$cur" = "$br" ]; then
      if [ -n "$clean" ]; then run git merge -q --ff-only "$tip"; echo "OK fast-forwarded $br to ${tip:0:8}"
      else echo "PARK $br is checked out with local changes, so not fast-forwarded; the session commits are at $ref (git merge --ff-only $ref)"; diverged=1 nb=$btip; fi
    else run git update-ref "refs/heads/$br" "$tip" "$btip"; echo "OK fast-forwarded $br to ${tip:0:8}"; fi
  elif git merge-base --is-ancestor "$tip" "$btip"; then echo "INFO $br here is already ahead of the session commit ${tip:0:8}"; nb=$btip
  else echo "PARK $br here has diverged from the session; the session commits are at $ref"; diverged=1 nb=$btip; fi
else
  run git branch "$br" "$tip"; echo "OK created branch $br at ${tip:0:8}"
  # A repo with no commits yet (one just created for the session) is on that branch already, its files not out.
  if [ "$cur" = "$br" ] && [ -z "$born" ]; then run git reset -q --hard "$tip"; fi
fi

if [ "$cur" != "$br" ] && [ -z "$diverged" ]; then
  if [ -n "$clean" ]; then
    if [ "$br" = - ]; then run git checkout -q --detach "$tip"; else run git checkout -q "$br"; fi
    echo "OK checked out $br (was on $cur)"; cur=$br
  else
    echo "PARK still on $cur with local changes; the session was on $br (not switched)"
  fi
fi

if [ "$work" = 1 ]; then
  if [ -n "$dry" ]; then
    after=$(git rev-parse HEAD); [ "$cur" = "$br" ] && after=$nb
    if [ -n "$clean" ] && [ "$after" = "$tip" ]; then echo "INFO would apply the session uncommitted changes"
    else echo "PARK would park the session uncommitted changes (not clean / not on ${tip:0:8})"; fi
  elif [ -n "$clean" ] && [ "$(git rev-parse HEAD)" = "$tip" ]; then
    if [ -s "$box/changes.patch" ] && ! git apply --whitespace=nowarn "$box/changes.patch"; then
      echo "PARK the session uncommitted changes did not apply; they are in $box/changes.patch"
    else
      [ -s "$box/untracked.tar" ] && tar -xf "$box/untracked.tar" --skip-old-files
      echo "OK applied the session uncommitted changes"
    fi
  else
    echo "PARK the session uncommitted changes are parked in $box (changes.patch, untracked.tar), not applied because this checkout is not clean or not on ${tip:0:8}"
  fi
fi
true
'

REPORT=()   # plain-text lines for the briefing
handoff_repo(){  # TOP SHEAD SBR SDIRTY
  local top=$1 shead=$2 sbr=$3 sdirty=$4
  local ptop=${MAP[$top]}
  local ref="refs/handoff/${sbr/#-/detached}"
  local box="$STATE/inbox/$TS/$(echo "${top#$HOME/}" | tr / _)"
  local work=0; [ "$sdirty" != 0 ] && work=1
  local head="$ptop: session was on $sbr @ ${shead:0:8}$([ $work = 1 ] && echo " with $sdirty uncommitted change(s)")"
  echo "  $head"; REPORT+=("- $head:")

  if [ -z "$DRY" ]; then
    local out
    if ! out=$(git -C "$top" push -q --no-verify "$PEER:$ptop" "+HEAD:$ref" 2>&1); then
      echo "      ! could not transfer commits: $out"
      REPORT+=("    ! commits could NOT be transferred (git push failed); they are still only on $SELF_HOST")
      item fail "${top##*/}" "its commits could not be sent, so they are still only here"; return 0
    fi
    if [ $work = 1 ]; then
      local tmp; tmp=$(mktemp -d)
      git -C "$top" diff --binary HEAD > "$tmp/changes.patch"
      (cd "$top" && git ls-files -o --exclude-standard -z | tar --null -T - -cf -) > "$tmp/untracked.tar"
      printf 'from=%s\nbranch=%s\nhead=%s\nsession=%s\n' "$SELF_HOST" "$sbr" "$shead" "$SID" > "$tmp/README"
      on_peer "mkdir -p $(q "$box")"
      "${RSYNC[@]}" "$tmp/" "$PEER:$box/"
      rm -rf "$tmp"
    fi
  fi

  local kind msg parked=""
  while read -r kind msg; do
    case "$kind" in
      OK)   echo "      ✓ $msg"; REPORT+=("    ✓ $msg") ;;
      PARK) echo "      ! $msg"; REPORT+=("    ! $msg"); parked=${parked:-$msg} ;;
      *)    echo "      · $msg"; REPORT+=("    · $msg") ;;
    esac
  done < <(on_peer "set -- $(q "$ptop") $(q "$ref") $(q "$sbr") $(q "$shead") $(q "$box") $work $(q "$DRY"); $apply_script" 2>&1 || true)
  if [ -n "$parked" ]; then item warn "${top##*/}" "$parked"
  else item ok "${top##*/}" "$sbr$([ $work = 1 ] && echo ", $sdirty uncommitted")"; fi
}

item ok "Whole conversation" "$(wc -c < "$TX" | numfmt --to=iec)B"
cyan "Repos this session worked in"
tops=()
while read -r t; do [ -n "$t" ] && tops+=("$t"); done < <(bash -c "$touched_scan" _ "$CWD" "$TX")
declare -A MAP=()
if [ ${#tops[@]} -eq 0 ]; then
  echo "  (none)"; REPORT+=("- No git repos involved.")
else
  INDEX=$(on_peer "$index_scan" | while IFS=$'\t' read -r p o; do printf '%s\t%s\n' "$p" "$(norm "$o")"; done)
  for t in "${tops[@]}"; do
    MAP[$t]=$(locate "$t")
    [ "${MAP[$t]}" = "$(remap "$t")" ] || REPORT+=("- $t on $SELF_HOST is ${MAP[$t]} here.")
  done
  declare -A D=()
  ptops=""; for t in "${tops[@]}"; do ptops+=" $(q "${MAP[$t]}")"; done
  while IFS=$'\t' read -r top rest; do [ -n "$top" ] && D[$top]=$rest; done < <(on_peer "set --$ptops; $repo_scan")
  while IFS=$'\t' read -r top shead sbr sdirty shash; do
    [ -n "$top" ] || continue
    ptop=${MAP[$top]}
    if [ -z "${D[$ptop]:-}" ]; then
      # This machine may be asleep from now on, so the repo goes across: the session's branch, with its history and origin.
      echo "  $ptop isn't on $PEER, so it's created there"
      origin=$(git -C "$top" remote get-url origin 2>/dev/null || true)
      if [ -z "$DRY" ]; then
        on_peer "git init -q $(q "$ptop")${origin:+ && git -C $(q "$ptop") remote add origin $(q "$origin")}"
      fi
      REPORT+=("- $ptop: was not here, so it was created from the session's branch${origin:+, origin set}; other branches aren't here.")
      if [ -z "$DRY" ]; then handoff_repo "$top" "$shead" "$sbr" "$sdirty"
      else item ok "${top##*/}" "$sbr, new there$([ "$sdirty" = 0 ] || echo ", $sdirty uncommitted")"; fi
      continue
    fi
    IFS=$'\t' read -r dhead dbr _ dhash <<<"${D[$ptop]}"
    if [ "$shead" = "$dhead" ] && { [ "$sdirty" = 0 ] || [ "$shash" = "$dhash" ]; }; then
      echo "  $ptop: already identical ($sbr @ ${shead:0:8})"
      REPORT+=("- $ptop: already identical here ($dbr @ ${dhead:0:8}).")
      item ok "${top##*/}" "$sbr, already the same there"
      continue
    fi
    handoff_repo "$top" "$shead" "$sbr" "$sdirty"
  done < <(bash -c "$repo_scan" _ "${tops[@]}")
fi

# The working folder follows its repos: inside one, the same spot in its peer copy; a workspace
# holding them, the folder that holds their peer copies the same way.
PCWD=$(remap "$CWD")
for t in "${tops[@]}"; do
  m=${MAP[$t]}
  if [ "$CWD" = "$t" ] || [[ $CWD == "$t"/* ]]; then PCWD=$m${CWD#"$t"}; break; fi
  rel=${t#"$CWD"}
  if [[ $t == "$CWD"/* && $m == *"$rel" ]]; then PCWD=${m%"$rel"}; break; fi
done
echo; echo "  working folder there: $PCWD"

# ---------------------------------------------------------------------------
# The briefing: the resumed session's first prompt
# ---------------------------------------------------------------------------
CWD_NOTE=""
on_peer "[ -d $(q "$PCWD") ]" || { CWD_NOTE="
NOTE: the working directory $PCWD does not exist here, so you were started in ~ instead."; PCWD=$PEER_HOME; }
if [ -n "$TELEPORT" ]; then
  INTRO="[Session teleported] This session has just been teleported from $SELF_HOST to $PEER_HOST: the whole conversation moved here at $(date '+%H:%M on %a %d %b') and it no longer exists on $SELF_HOST."
else
  INTRO="[Session handoff] You've just inherited this session. It was running on $SELF_HOST until $(date '+%H:%M on %a %d %b'); it now continues here on $PEER_HOST. The last turn in the transcript may look unfinished (it was the handoff itself); don't repeat it."
fi
BRIEFING="$INTRO Paths earlier in the conversation are $SELF_HOST's: use the ones below. Anything that was running on $SELF_HOST (dev servers, background shells, watchers) did not come with you; restart what's needed here.

Working directory: $PCWD (was $CWD)$CWD_NOTE

Git state after the handoff (✓ done, ! needs attention, · info):
$(printf '%s\n' "${REPORT[@]}")

Please: (1) check git status and that you're on the right branch in each repo above, and that whatever else the work leans on is here too (env files, local config, credentials, services it talks to); say what's missing; (2) don't switch branches, merge, or apply parked work over local changes without asking me first; (3) then give me a short recap of where we were and the next step."

cyan "Briefing for $PEER"
sed 's/^/  │ /' <<<"$BRIEFING"

if [ -n "$DRY" ]; then echo; ok "dry run, nothing was changed"; exit 0; fi

# ---------------------------------------------------------------------------
# Transcript (last, to capture as much as possible), then resume it on the peer
# ---------------------------------------------------------------------------
cyan "Transcript → $PEER"
SRC_DIR=$(dirname "$TX")
DST_DIR="$PEER_HOME/.claude/projects/$(encode "$PCWD")"
bf="$STATE/briefings/$SID.txt"
on_peer "mkdir -p $(q "$DST_DIR") $(q "$STATE/briefings") ~/.claude/file-history"
BK=(--update --backup --suffix=".handoff-bak-$TS")
"${RSYNC[@]}" "${BK[@]}" "$TX" "$PEER:$DST_DIR/"
[ -d "$SRC_DIR/$SID" ] && "${RSYNC[@]}" "${BK[@]}" "$SRC_DIR/$SID" "$PEER:$DST_DIR/"
[ -d "$HOME/.claude/file-history/$SID" ] &&
  "${RSYNC[@]}" "${BK[@]}" "$HOME/.claude/file-history/$SID" "$PEER:$PEER_HOME/.claude/file-history/"
ok "copied $(wc -c < "$TX" | numfmt --to=iec) transcript"

# The resume can't answer a trust prompt: trust the folder there if this machine trusts it or a folder above it.
TRUST_PY='
import json, os, sys
path, cwd = os.path.expanduser("~/.claude.json"), sys.argv[1]
d = json.load(open(path)) if os.path.exists(path) else {}
projects = d.setdefault("projects", {})
if sys.argv[2:] == ["set"]:
    projects.setdefault(cwd, {})["hasTrustDialogAccepted"] = True
    json.dump(d, open(path + ".handoff-tmp", "w"), indent=2)
    os.replace(path + ".handoff-tmp", path)
    sys.exit(0)
while True:
    if projects.get(cwd, {}).get("hasTrustDialogAccepted"):
        sys.exit(0)
    if cwd == os.path.dirname(cwd):
        sys.exit(1)
    cwd = os.path.dirname(cwd)
'
# Never the home folder the resume falls back to when the working folder is missing there.
if [ -z "$CWD_NOTE" ] && ! on_peer "python3 -c $(q "$TRUST_PY") $(q "$PCWD")" && python3 -c "$TRUST_PY" "$CWD"; then
  on_peer "python3 -c $(q "$TRUST_PY") $(q "$PCWD") set" && ok "trusted $PCWD on $PEER, as $CWD is trusted here"
fi

cyan "Resuming on $PEER"
# A file, as on_peer's stdin carries the script.
tmp=$(mktemp); printf '%s\n' "$BRIEFING" > "$tmp"; "${RSYNC[@]}" "$tmp" "$PEER:$bf"; rm -f "$tmp"
if ! out=$(on_peer "cd $(q "$PCWD") && PATH=\$HOME/.local/bin:\$PATH claude --bg --resume $(q "$SID") --name $(q "↪ $TITLE") --remote-control $(q "↪ $TITLE") \"\$(cat $(q "$bf"))\"" 2>&1); then
  sed 's/^/  /' <<<"$out"
  grep -q 'not trusted' <<<"$out" &&
    die "$PCWD isn't trusted on $PEER, and $CWD isn't trusted here either. Open it once in Claude there and accept the prompt, then run /handoff again: it picks up where this left off."
  die "couldn't resume it on $PEER"
fi
sed 's/^/  /' <<<"$out"

if [ -n "$TELEPORT" ]; then
  [ -n "$BG_ID" ] && { PATH=$HOME/.local/bin:$PATH claude rm "$BG_ID" >/dev/null 2>&1 || true; }
  rm -rf "$TX" "$SRC_DIR/$SID" "$HOME/.claude/file-history/$SID"
  ok "removed it from $SELF_HOST"
fi

cyan "Done"
ok "\"↪ $TITLE\" is running on $PEER with Remote Control on: open it from the Claude app there, claude.ai/code, or claude attach"
