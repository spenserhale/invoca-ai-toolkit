# Changelog

All notable changes to this project are documented here. Versions follow semver.

## 0.3.0 - 2026-12-01

### Added

- `invoca upgrade` downloads the latest release binary, verifies its SHA256, and replaces the running executable. `--check` reports without installing, `--version` picks a release, `--dry-run` previews, and `--force` reinstalls or downgrades. Versions before this one need to reinstall once to get it: rerun `install.sh` (unset `INVOCA_TOOLKIT_VERSION` if you pinned it), or on Windows download the new `invoca-windows-x64.exe`.
- Releases include a Linux arm64 binary, so `install.sh` and `invoca upgrade` work on that platform.

### Security

- Standalone binaries no longer load `bunfig.toml` from the directory they run in. A `preload` entry there could run code.
- Standalone binaries no longer load `.env` into the process environment. A `.env` in an untrusted folder could set `HTTPS_PROXY` and `NODE_TLS_REJECT_UNAUTHORIZED=0`. Configuration settings in `.env` still work; other variables such as `INVOCA_FEEDBACK_ENDPOINT` must be exported.
- `invoca upgrade` always verifies TLS, even when `NODE_TLS_REJECT_UNAUTHORIZED=0` is set.

## 0.2.0 - 2026-11-10

### Added

- OS keychain credential storage via `Bun.secrets` (service `invoca-toolkit`, entry `INVOCA_OAUTH_TOKEN`). Enter the token once without it being shown; the CLI and MCP server find it with no `.env` and no MCP `env` block.
- `invoca auth set|list|delete|migrate`. `set` uses a hidden TTY prompt or `--stdin` and never accepts the secret as an argument; `delete` requires `--force`; `migrate` copies `.env` tokens into the keychain without editing files and returns a `clean_up` list.
- SDK `loadConfig()` (async, keychain-aware), `SecretStore`, `bunSecretStore()`, `readKeychainValues()`, `CREDENTIAL_KEYS`.
- `INVOCA_KEYCHAIN=0` disables the keychain lookup.
- MCP `config_status` tool (read-only; reports credential presence and source, never values).
- `config show` reports `keychain.status`, `env_files`, and real per-field sources (`env`, `envfile:<path>`, `keychain`, `profile`, `default`).
- Docs: `docs/guides/configuration.md`, `docs/guides/security.md`, `docs/decisions/0001-os-keychain-credential-store.md`.

### Changed

- Credential precedence is now: explicit flag/profile > process env > nearest `.env` > OS keychain > default.
- `resolveConfig()` also reads the nearest `.env` files (upwards from cwd) and returns `sources`, `credentialSources`, `keychain`, and `envFiles`. When `env` is passed explicitly without `cwd`, no `.env` files are read.
- Every CLI command and MCP tool resolves config with `await loadConfig()`, per call.
- All packages bumped to 0.2.0; regenerated `packages/cli/SKILL.md`.

## 0.1.1 - 2026-05-12

- Configurable installer; standalone CLI binaries published from CI.

## 0.1.0 - 2026-05-12

- Initial SDK, CLI, and MCP server for the Invoca Platform API.
