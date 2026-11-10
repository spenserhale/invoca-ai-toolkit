import { buildCommand } from "@stricli/core";
import { bunSecretStore, loadConfig } from "@invoca-toolkit/sdk";
import { migrateCredentials } from "../../lib/auth.js";
import { runCommand } from "../../lib/errors.js";
import { deliverFlag, formatFlags } from "../../lib/flags.js";
import { emit } from "../../lib/render.js";
import { dryRunFlag, type AuthOutputFlags } from "./shared.js";

interface Flags extends AuthOutputFlags {
  readonly overwrite: boolean;
  readonly "dry-run": boolean;
}

export const authMigrateCommand = buildCommand({
  docs: {
    brief: "Copy plaintext credentials from .env files into the keychain",
    fullDescription:
      "Stores every credential whose active source is a .env file in the OS keychain, skipping " +
      "keys already there unless --overwrite. Process-environment values (op run, CI) are left " +
      "alone. Files are not edited: remove the listed clean_up lines yourself, because a .env " +
      "value keeps overriding the keychain until you do.",
  },
  parameters: {
    flags: {
      overwrite: {
        kind: "boolean",
        brief: "Replace keys that already exist in the keychain",
        default: false,
      },
      ...dryRunFlag,
      ...formatFlags,
      ...deliverFlag,
    },
  },
  async func(this: void, flags: Flags) {
    await runCommand(async () => {
      const store = bunSecretStore();
      const config = await loadConfig({ secretStore: store });
      const result = await migrateCredentials({
        store,
        config,
        dryRun: flags["dry-run"],
        overwrite: flags.overwrite,
      });
      await emit(flags.csv ? result.credentials : result, flags);
    });
  },
});
