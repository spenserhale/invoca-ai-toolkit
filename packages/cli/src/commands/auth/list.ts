import { buildCommand } from "@stricli/core";
import { bunSecretStore, loadConfig } from "@invoca-toolkit/sdk";
import { listCredentials } from "../../lib/auth.js";
import { runCommand } from "../../lib/errors.js";
import { deliverFlag, formatFlags } from "../../lib/flags.js";
import { emit } from "../../lib/render.js";
import type { AuthOutputFlags } from "./shared.js";

export const authListCommand = buildCommand({
  docs: {
    brief: "Show which credentials are in the keychain and which source is active",
    fullDescription:
      "Lists every credential key with its keychain state (set/missing/unknown) and the source " +
      "that currently wins (env, envfile:<path>, keychain, or missing). Values are never printed.",
  },
  parameters: {
    flags: { ...formatFlags, ...deliverFlag },
  },
  async func(this: void, flags: AuthOutputFlags) {
    await runCommand(async () => {
      const store = bunSecretStore();
      const config = await loadConfig({ secretStore: store });
      const result = await listCredentials(store, config);
      await emit(flags.csv ? result.credentials : result, flags);
    });
  },
});
