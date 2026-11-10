---
title: Security
description: How invoca-toolkit handles credentials.
---

# Security

- **Secrets never go in argv.** `invoca auth set` reads the token from a hidden TTY prompt or from stdin (`--stdin`); it has no flag or positional for the value, so it stays out of shell history and process listings. (Legacy exception: `invoca profile save --oauth-token` still takes a flag and writes `profiles.json` in plaintext, mode 0600.)
- **The OS keychain is the persistent no-plaintext store.** Entries live under service `invoca-toolkit`, named by env var. There is no plaintext fallback file.
- **Output never contains secret values.** `auth list`, `auth set`, `auth migrate`, `config show`, and the MCP `config_status` tool report presence and source only.
- **The MCP server is read-only for secrets.** It reads the keychain per tool call but exposes no tool that writes or deletes credentials.
- **Tests never touch the real keychain.** Unit tests inject an in-memory `SecretStore`; spawned CLI and MCP tests run with `INVOCA_KEYCHAIN=0`, a temp `HOME`, and a temp working directory.
- The keychain protects at rest only; code running as your user after access is granted can read it.
