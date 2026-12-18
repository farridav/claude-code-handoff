#!/usr/bin/env bash
# Runs hooks/peer-check.sh as a peer would, against a stand-in `claude` and home folder: it prints the
# hostname, then the open sessions with their transcripts, less the one whose transcript is gone.
set -euo pipefail

script=$(cd "$(dirname "$0")/.." && pwd)/hooks/peer-check.sh
home=$(mktemp -d)
trap 'rm -rf "$home"' EXIT

mkdir -p "$home/.local/bin" "$home/.claude/projects/-home-sam-shop"
touch "$home/.claude/projects/-home-sam-shop/def-456.jsonl"
cat > "$home/.local/bin/claude" <<'EOF'
#!/bin/sh
echo '[{"sessionId": "def-456", "name": "Checkout"}, {"sessionId": "gone-1", "name": "Cleared"}]'
EOF
chmod +x "$home/.local/bin/claude"

# Sent as the pane sends it: read whole, then run by bash.
actual=$(HOME=$home bash -c "$(cat "$script")" peer-check)
expected="$(hostname)
[{\"sessionId\": \"def-456\", \"name\": \"Checkout\", \"transcript\": \"$home/.claude/projects/-home-sam-shop/def-456.jsonl\"}]"

if [ "$actual" != "$expected" ]; then
  printf 'peer-check.sh printed:\n%s\n\nexpected:\n%s\n' "$actual" "$expected" >&2
  exit 1
fi
echo "peer-check.sh: ok"
