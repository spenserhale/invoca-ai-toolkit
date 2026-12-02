---
title: Configuration
description: How the invoca CLI, MCP server, and SDK resolve config and credentials, including OS keychain storage.
---

# Configuration

## What is a secret here

Only `INVOCA_OAUTH_TOKEN` is a secret. Everything else (`INVOCA_NETWORK`,
`INVOCA_ROLE`, `INVOCA_ADVERTISER_ID`, `INVOCA_NETWORK_ID`,
`INVOCA_AFFILIATE_ID`, timeouts, base-URL overrides) is ordinary config and
belongs in env, `.env`, or a profile. Only secrets go in the keychain.

## Precedence

For every value, highest wins:

```
explicit input (CLI flag / --profile) > process env > nearest .env > OS keychain (secrets only) > default
```

- **Process env**: exported variables, `op run`, CI secrets, or an MCP host `env` block.
- **Nearest `.env`**: `.env` files are searched from the working directory up to `/`; the nearest file wins per key. The standalone binary reads only the configuration settings from `.env`. It does not load other variables from it, such as `HTTPS_PROXY`, `NODE_TLS_REJECT_UNAUTHORIZED` or `INVOCA_FEEDBACK_ENDPOINT`; export those instead.
- **OS keychain**: entries under service `invoca-toolkit`, named by env var (`INVOCA_OAUTH_TOKEN`).
- A `.env` value beats the keychain. If you move a token into the keychain, delete it from `.env`.

Inspect the result with `invoca config show` (token shown as `<set>`, with its
source and `keychain.status`) or `invoca auth list`.

## OS keychain setup

Interactive (hidden prompt, nothing echoed):

```sh
invoca auth set oauth
```

Non-interactive (scripts, agents). The value is read from stdin, never from an argument:

```sh
pbpaste | invoca auth set oauth --stdin
op read 'op://Private/Invoca/token' | invoca auth set oauth --stdin
```

Check it:

```sh
invoca auth list
security find-generic-password -s invoca-toolkit -a INVOCA_OAUTH_TOKEN   # macOS
```

| Command | What it does |
|---|---|
| `invoca auth set <resource> [--key NAME] [--stdin] [--dry-run]` | Store a credential. TTY: hidden prompt. `--stdin`: one trimmed value. No TTY and no `--stdin`: exit 2. Reports `stored`/`would_store` and `shadowed_by` when env or `.env` still overrides it. |
| `invoca auth list` | Every credential key, its keychain state (`set`/`missing`/`unknown`), and the active source. Never prints values. |
| `invoca auth delete <resource> [--key NAME] --force [--dry-run]` | Remove keychain entries. Refuses without `--force` (exit 2). Reports `deleted`/`not_found`. |
| `invoca auth migrate [--dry-run] [--overwrite]` | Copy credentials whose active source is a `.env` file into the keychain. Skips existing entries unless `--overwrite`. Leaves process-env values alone. |

Resources: `oauth` (`INVOCA_OAUTH_TOKEN`).

### Migrating from `.env`

```sh
invoca auth migrate --dry-run    # preview
invoca auth migrate              # store
# then delete the INVOCA_OAUTH_TOKEN line from every file listed in clean_up
invoca auth list                 # active_source should now read keychain
```

`migrate` never edits files. Until you delete the `.env` line, the `.env`
value keeps winning over the keychain. Profile tokens in
`~/.config/invoca/profiles.json` are not migrated: they are per-profile
explicit overrides and the keychain holds a single entry per credential.

### Turning it off

Set `INVOCA_KEYCHAIN=0` (or `false`, `no`, `off`) in env or `.env` to skip the
lookup entirely, for example in CI or on headless Linux. `config show` then
reports `keychain.status: disabled`.

## MCP server without an env block

The MCP server reads the keychain on every tool call, so a rotated token
applies without a restart. Recommended host config:

```json
{
  "mcpServers": {
    "invoca": {
      "command": "bun",
      "args": ["run", "/abs/path/invoca-toolkit/packages/mcp/src/index.ts"]
    }
  }
}
```

Non-secret values (`INVOCA_NETWORK`, `INVOCA_ROLE`, IDs) can still go in an
`env` block; keep the token out of it. The `config_status` tool shows what
the server resolved, without values. There is no MCP tool that writes or
deletes secrets.

## SDK

`resolveConfig()` stays synchronous and never touches the keychain. Use
`await loadConfig()` to add the keychain lookup; pass `secretStore: null` to
skip it or inject your own `SecretStore`. When you pass `env` explicitly,
`.env` files are only read if you also pass `cwd`.

## Caveats

- **macOS access dialog**: a different binary than the one that created an entry (a Bun upgrade, or the compiled `invoca` binary vs `bun run`) may trigger a Keychain prompt. Choose "Always Allow".
- **Linux** needs a running Secret Service daemon (GNOME Keyring or KWallet). Without one the keychain reports `unavailable` and env/.env still work.
- **Bun only**: lookup uses `Bun.secrets` (Bun 1.3+). SDK consumers on Node get the old env-only behavior.
- The keychain protects the token at rest. It does not protect it from code already running as your user once access is granted.
