#!/usr/bin/env bash
# Answer a peer check from another machine: print this machine's hostname, then its open sessions
# as JSON, each with the path of its transcript. A session whose transcript has been cleared is left out.
#
#   peer-check.sh
hostname
PATH=$HOME/.local/bin:$PATH claude agents --json | python3 -c '
import glob, json, os, sys

home = os.path.expanduser("~")
sessions = []
for agent in json.load(sys.stdin):
    session_id = agent.get("sessionId")
    transcripts = glob.glob(f"{home}/.claude/projects/*/{session_id}.jsonl")
    if transcripts:
        sessions.append(dict(agent, transcript=transcripts[0]))
print(json.dumps(sessions))
'
