import { buildCommand } from "@stricli/core";
import { bunSecretStore, InvocaError } from "@invoca-toolkit/sdk";
import { deleteCredentials, parseResource, selectCredentialKeys } from "../../lib/auth.js";
import { runCommand } from "../../lib/errors.js";
import { deliverFlag, formatFlags } from "../../lib/flags.js";
import { emit } from "../../lib/render.js";
import { dryRunFlag, keyFlag, resourcePositional, type AuthOutputFlags } from "./shared.js";

interface Flags extends AuthOutputFlags {
  readonly key?: string;
  readonly force: boolean;
  readonly "dry-run": boolean;
}

export const authDeleteCommand = buildCommand({
  docs: {
    brief: "Remove a credential from the OS keychain (requires --force)",
    fullDescription:
      "Deletes the resource's keychain entries, or only --key. Values set through env or .env " +
      "are not touched.",
  },
  parameters: {
    positional: resourcePositional,
    flags: {
      ...keyFlag,
      force: {
        kind: "boolean",
        brief: "Confirm the deletion",
        default: false,
      },
      ...dryRunFlag,
      ...formatFlags,
      ...deliverFlag,
    },
  },
  async func(this: void, flags: Flags, resourceArg: string) {
    await runCommand(async () => {
      const resource = parseResource(resourceArg);
      const keys = selectCredentialKeys(resource, flags.key);
      if (!flags.force && !flags["dry-run"]) {
        throw new InvocaError({
          code: "E_VALIDATION",
          message: "Deleting a keychain entry needs --force",
          hint: `Preview with --dry-run, then run: invoca auth delete ${resource} --force`,
        });
      }
      const result = await deleteCredentials({
        resource,
        keys,
        store: bunSecretStore(),
        dryRun: flags["dry-run"],
      });
      await emit(flags.csv ? result.credentials : result, flags);
    });
  },
});
