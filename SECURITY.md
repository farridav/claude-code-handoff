# Security policy

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub instead: [open a security advisory](https://github.com/farridav/claude-code-handoff/security/advisories/new).

Include what you found, how to reproduce it, and what an attacker could do with it. You'll get a reply within a week. Once a fix is released, the advisory is published with credit to you, unless you'd rather stay anonymous.

## Supported versions

Fixes go into the latest release only.

## What the mod can reach

The mod runs inside Claude Code with the permissions its hooks module is given. When you type `/handoff`, it runs `hooks/handoff.sh`, which:

- connects over ssh, with your own keys and config, to the peers you named, and nowhere else;
- pushes the current commit of each repo the session worked in to a `refs/handoff/<branch>` ref on the peer, and copies its uncommitted changes there;
- on the peer, only creates or fast-forwards branches, switches branch only on a clean checkout, and parks anything else in `~/.claude/handoff/inbox/`;
- copies the session's transcript and file history into the peer's `~/.claude`, keeping anything it replaces as `*.handoff-bak-<timestamp>`;
- lists the git repos under the peer's home folder with their `origin`, to find where each repo lives there;
- marks the working folder trusted in the peer's `~/.claude.json`, only when the same folder, or one above it, is trusted in this machine's;
- starts `claude --bg --resume <session> --remote-control` on the peer, which links that session to your claude.ai account.

It never changes this machine, and changes no other Claude Code setting on either.
