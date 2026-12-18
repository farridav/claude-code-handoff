# Security policy

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub instead: [open a security advisory](https://github.com/farridav/claude-code-handoff/security/advisories/new).

Include what you found, how to reproduce it, and what an attacker could do with it. You'll get a reply within a week. Once a fix is released, the advisory is published with credit to you, unless you'd rather stay anonymous.

## Supported versions

Fixes go into the latest release only.

## What the mod can reach

The mod runs inside Claude Code with the permissions its hooks module is given. It:

- connects over ssh, with your own keys and config, to the peers you named, and nowhere else;
- lists the sessions open there with `claude agents --json`, and checks which have a transcript;
- when you press Remote Control on one, sends `hooks/remote-control.sh` there, which stops that session and starts `claude --bg --resume <session> --remote-control` in its folder, linking it to your claude.ai account.

It never changes this machine, and changes no Claude Code setting on either.
