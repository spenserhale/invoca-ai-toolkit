import { InvocaClient, loadConfig, type InvocaConfig, type ResolvedConfig } from "@invoca-toolkit/sdk";
import { loadProfile } from "./profiles.js";

export interface SdkFactoryFlags {
  readonly profile?: string;
}

/**
 * Resolve config for a CLI command: explicit profile values, then env,
 * nearest .env, and the OS keychain (see loadConfig in the SDK).
 */
export async function resolveCliConfig(flags: SdkFactoryFlags = {}): Promise<ResolvedConfig> {
  const profile = flags.profile ? loadProfile(flags.profile) : undefined;
  return loadConfig(profile);
}

export async function buildClient(flags: SdkFactoryFlags = {}): Promise<InvocaClient> {
  return new InvocaClient(await resolveCliConfig(flags));
}

export function buildClientFromConfig(config: InvocaConfig): InvocaClient {
  return new InvocaClient(config);
}
