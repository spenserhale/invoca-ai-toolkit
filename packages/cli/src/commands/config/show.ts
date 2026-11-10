import { buildCommand } from "@stricli/core";
import { runCommand } from "../../lib/errors.js";
import { emit } from "../../lib/render.js";
import type { ResolvedConfig } from "@invoca-toolkit/sdk";
import { resolveCliConfig } from "../../lib/sdk.js";
import { formatFlags, profileFlag, deliverFlag } from "../../lib/flags.js";

interface Flags {
  readonly toon: boolean;
  readonly json: boolean;
  readonly csv: boolean;
  readonly deliver?: string;
  readonly profile?: string;
}

interface FieldView {
  readonly value: string | undefined;
  /** "env", "envfile:<path>", "keychain", "profile", "default", or "unset". */
  readonly source: string;
  readonly env_var?: string;
}

function fromSources(
  config: ResolvedConfig,
  envVar: string,
  value: string | undefined,
  fallback: "default" | "unset" = "unset",
): FieldView {
  const source = config.sources[envVar];
  if (source && value !== undefined) return { value, source, env_var: envVar };
  if (value !== undefined && fallback === "default") return { value, source: "default", env_var: envVar };
  if (value !== undefined) return { value, source: "profile", env_var: envVar };
  return { value: undefined, source: "unset", env_var: envVar };
}

export const configShowCommand = buildCommand({
  docs: {
    brief:
      "Show resolved configuration with source labels (token is never printed)",
  },
  parameters: {
    flags: {
      ...formatFlags,
      ...deliverFlag,
      ...profileFlag,
    },
  },
  async func(this: void, flags: Flags) {
    await runCommand(async () => {
      const config = await resolveCliConfig(flags);

      const role = fromSources(config, "INVOCA_ROLE", config.role);
      const network = fromSources(config, "INVOCA_NETWORK", config.network, "default");
      const advertiser_id = fromSources(config, "INVOCA_ADVERTISER_ID", config.advertiserId);
      const network_id = fromSources(config, "INVOCA_NETWORK_ID", config.networkId);
      const affiliate_id = fromSources(config, "INVOCA_AFFILIATE_ID", config.affiliateId);
      const tokenSource = config.credentialSources.INVOCA_OAUTH_TOKEN ?? "missing";
      const oauth_token: FieldView = config.oauthToken
        ? {
            value: "<set>",
            source: tokenSource === "override" ? "profile" : tokenSource,
            env_var: "INVOCA_OAUTH_TOKEN",
          }
        : { value: undefined, source: "unset", env_var: "INVOCA_OAUTH_TOKEN" };
      const timeout_ms = fromSources(config, "INVOCA_TIMEOUT_MS", String(config.timeoutMs), "default");

      const view = {
        role,
        network,
        advertiser_id,
        network_id,
        affiliate_id,
        oauth_token,
        timeout_ms,
        profile: flags.profile ?? null,
        keychain: config.keychain,
        env_files: config.envFiles,
      };

      await emit(view, flags);
    });
  },
});
