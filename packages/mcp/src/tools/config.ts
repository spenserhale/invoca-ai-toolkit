import { z } from "zod";
import type { FastMCP } from "fastmcp";
import { CREDENTIAL_KEYS, loadConfig } from "@invoca-toolkit/sdk";

/**
 * Read-only view of the resolved configuration. Secret values are never
 * returned, only whether each credential is set and where it came from.
 * There is deliberately no MCP tool that writes or deletes secrets; use the
 * CLI `invoca auth` commands for that.
 */
export function registerConfigTools(server: FastMCP): void {
  server.addTool({
    name: "config_status",
    description:
      "Show the resolved Invoca configuration (network, role, IDs) and whether each credential is set and from which source (env, envfile, keychain). Never returns secret values.",
    parameters: z.object({}),
    annotations: { readOnlyHint: true },
    execute: async () => {
      const config = await loadConfig();
      const credentials = Object.fromEntries(
        CREDENTIAL_KEYS.map((key) => [
          key,
          {
            status: config.credentialSources[key] === "missing" ? "missing" : "set",
            source: config.credentialSources[key] ?? "missing",
          },
        ]),
      );
      return JSON.stringify(
        {
          network: config.network,
          role: config.role ?? null,
          advertiser_id: config.advertiserId ?? null,
          network_id: config.networkId ?? null,
          affiliate_id: config.affiliateId ?? null,
          timeout_ms: config.timeoutMs,
          credentials,
          keychain: config.keychain,
          env_files: config.envFiles,
        },
        null,
        2,
      );
    },
  });
}
