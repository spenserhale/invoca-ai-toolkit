---
title: "0001: Store the Invoca OAuth token in the OS keychain with Bun.secrets"
description: "INVOCA_OAUTH_TOKEN can live in the OS credential store via Bun.secrets, resolved after env and .env."
status: accepted
date: 2026-11-10
decision-makers: "Spenser Hale"
---

## Context

Before 0.2.0 the OAuth token could only live in plaintext at rest: exported in a
shell startup file, a project `.env`, `~/.config/invoca/profiles.json`, or an
MCP host `env` block. GUI MCP hosts do not inherit the shell, so users pasted
the token into host config files. This mirrors the decision already made in
wide-search-toolkit (its ADR 0007).

## Options considered

1. **`Bun.secrets`**: built into Bun 1.3+, covers macOS Keychain, libsecret, and Windows Credential Manager with no native dependency. Bun only.
2. **`keytar` / `@napi-rs/keyring`**: Node-compatible but add native per-platform deps; `keytar` is archived.
3. **Shelling out to `security`**: macOS only and leaks the value to `ps`.

## Decision

Store credentials with `Bun.secrets` under service `invoca-toolkit`, one entry
per env-var name. Only secrets are stored (today just `INVOCA_OAUTH_TOKEN`);
network, role, and IDs stay ordinary config.

```
explicit input (flag/profile) > process env > nearest .env > OS keychain > default
```

The keychain is read only for credentials not otherwise supplied, failures are
reported as `unavailable` rather than thrown, and `INVOCA_KEYCHAIN=0` disables
the lookup. Writes happen only through CLI `auth` commands; the MCP server has
no secret-writing tool. `auth migrate` never edits files. No plaintext fallback
store, no multiple keychain profiles.

`auth delete` uses `--force` rather than `--yes` because this CLI's vocabulary
lint bans `--yes` and every other destructive command uses `--force`.

## Consequences

- MCP host configs no longer need the token in an `env` block.
- `resolveConfig()` stays synchronous; new async `loadConfig()` adds the keychain and is used by every CLI command and MCP tool.
- `resolveConfig()` now also reads the nearest `.env` files (upwards from cwd) and reports per-value sources, so the CLI can tell `.env` from process env even though Bun auto-loads the cwd `.env`.
- macOS may prompt when a different binary reads an entry (Bun upgrade, compiled `invoca` binary).

## Revisit when

- The CLI or MCP server must run on Node.
- Users need several keychain profiles.

## Links

- Guide: [Configuration](../guides/configuration.md)
- Guide: [Security](../guides/security.md)
