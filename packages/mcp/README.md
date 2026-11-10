# @invoca-toolkit/mcp

MCP server for Invoca, built with [FastMCP](https://github.com/punkpeye/fastmcp).

## Tools

| Tool | Description |
|------|-------------|
| `transactions_list` | List transactions for an advertiser, network, or affiliate |
| `transactions_get` | Fetch one transaction by ID |
| `signal_apply` | Apply signals / custom data to a call |
| `signal_update` | Update signals on a call |
| `ringpool_allocate` | Allocate a promo number from a RingPool |
| `bulk_ringpool_allocate` | Allocate numbers from several RingPools |
| `config_status` | Read-only: resolved config and credential presence/source (never values) |

There is deliberately no tool that writes or deletes secrets.

## Credentials

Config is resolved on every tool call with `loadConfig()`: process env >
nearest `.env` > OS keychain. Store the token once with the CLI and the server
finds it, so the host config needs no token:

```sh
invoca auth set oauth
```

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

Non-secret values (`INVOCA_NETWORK`, `INVOCA_ROLE`, `INVOCA_*_ID`) can go in an
`env` block if you don't keep them in a `.env`. A rotated keychain token applies
without restarting the server. See
[`docs/guides/configuration.md`](../../docs/guides/configuration.md).

## Development

```bash
bun run dev       # stdio mode
bun run inspect   # FastMCP inspector
bun test          # stdio e2e (runs with INVOCA_KEYCHAIN=0)
```
