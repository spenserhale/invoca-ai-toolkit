# Invoca Toolkit

Invoca Platform Tools

A monorepo containing the SDK, CLI, and MCP server for the Invoca API.

## Packages

| Package | Description |
|---------|-------------|
| [`@invoca-toolkit/sdk`](./packages/sdk) | Core SDK with types, API client, and business logic |
| [`@invoca-toolkit/cli`](./packages/cli) | Command-line interface (Stricli) |
| [`@invoca-toolkit/mcp`](./packages/mcp) | MCP server for AI assistants (FastMCP) |

## Install the CLI

### Recommended: standalone binary

No Node.js, no npm, no PATH conflicts. One file.

**macOS and Linux:**

```sh
curl -fsSL https://raw.githubusercontent.com/spenserhale/invoca-ai-toolkit/main/scripts/install.sh | sh
```

The script detects your OS + architecture, downloads the matching binary from the latest release, verifies its SHA256, and installs to `$HOME/.local/bin/invoca`.
Set `INVOCA_TOOLKIT_VERSION=v0.3.0` to pin a release or
`INVOCA_TOOLKIT_INSTALL=$HOME/bin` to choose the install directory.

**Windows:** download `invoca-windows-x64.exe` from the [latest release](https://github.com/spenserhale/invoca-ai-toolkit/releases/latest) and put it on your `PATH`.

**Upgrade:** run `invoca upgrade`, or `invoca upgrade --check` to see whether a newer release exists. Version 0.2.0 and older have no `upgrade` command, so reinstall once: rerun the install command with `INVOCA_TOOLKIT_VERSION` unset, or on Windows download the new `.exe`.

After install, run `invoca --help` or `invoca agent-context --json` to see every command.

The Release workflow signs and notarizes both macOS binaries. For a manual
build of an existing tag, run `gh workflow run release.yml -f tag=vX.Y.Z`.

## Configure the CLI

Set credentials + role defaults once in your shell startup file (`~/.zshrc`
for zsh, `~/.bashrc` for bash) so every new terminal session is ready:

```sh
cat >> ~/.zshrc <<'EOF'
# Invoca CLI
export INVOCA_OAUTH_TOKEN="<your-raw-token>"      # no Bearer prefix
export INVOCA_NETWORK="<your-subdomain>"          # e.g. "mynetwork"
export INVOCA_ROLE="advertiser"                   # advertiser | network | affiliate
export INVOCA_ADVERTISER_ID="<your-advertiser-id>"
EOF

source ~/.zshrc
```

### Keep the token out of plaintext: OS keychain

Instead of exporting `INVOCA_OAUTH_TOKEN`, store it once in the OS keychain
(macOS Keychain, Linux Secret Service, Windows Credential Manager):

```sh
invoca auth set oauth                         # hidden prompt
op read 'op://Private/Invoca/token' | invoca auth set oauth --stdin
invoca auth list                              # keychain state + active source, never values
invoca auth migrate --dry-run                 # move a .env token into the keychain
```

Precedence: flag/profile > env > nearest `.env` > keychain. Set
`INVOCA_KEYCHAIN=0` to skip the lookup. The MCP server reads the keychain too,
so its host config needs no token in an `env` block. Details:
[`docs/guides/configuration.md`](./docs/guides/configuration.md).

`INVOCA_ROLE` + the matching `INVOCA_<ROLE>_ID` let you omit `--as` / `--id`
on every command. Override on a single call with `--as <role> --id <id>` when
you need to peek at a different role. Run `invoca config show` to see
exactly what got resolved. Full reference: [`packages/cli/README.md`](./packages/cli/README.md).

## Getting Started (from source)

```bash
# Install dependencies
bun install

# Build all packages
bun run build

# Run the CLI
bun run dev:cli -- --help

# Run the MCP server (stdio mode for Claude Desktop)
bun run dev:mcp
```

## Architecture

```
packages/sdk/     <-- Types, API client, business logic (foundation)
    ^       ^
    |       |
packages/cli/   packages/mcp/
    (Stricli)    (FastMCP)
```

Both the CLI and MCP server are thin wrappers over the SDK. If the REST API
changes, you update the SDK and both consumers get the fix automatically.

## Development

```bash
# Run tests across all packages
bun test

# Build a specific package
cd packages/sdk && bun run build
```

## Adding a New API Operation

1. Add types to `packages/sdk/src/types.ts`
2. Add the client method to `packages/sdk/src/client.ts`
3. Add a CLI command in `packages/cli/src/commands/`
4. Add an MCP tool in `packages/mcp/src/tools/`
