import { buildCommand } from "@stricli/core";
import { runCommand } from "../lib/errors.js";
import { resolveFormat } from "../lib/output.js";
import { emit } from "../lib/render.js";
import { parseDeliverTarget } from "../lib/deliver.js";
import { deliverFlag, formatFlags } from "../lib/flags.js";
import { defaultUpgradeDeps, runUpgrade } from "../lib/upgrade.js";

interface Flags {
  readonly check: boolean;
  readonly force: boolean;
  readonly "dry-run": boolean;
  readonly version?: string;
  readonly toon: boolean;
  readonly json: boolean;
  readonly csv: boolean;
  readonly deliver?: string;
}

export const upgradeCommand = buildCommand({
  docs: {
    brief: "Upgrade the standalone binary to the latest release",
    fullDescription:
      "Downloads the matching binary from GitHub Releases, verifies its SHA256, and replaces the " +
      "running executable. Works only for the standalone binary; --check works anywhere.",
  },
  parameters: {
    flags: {
      check: {
        kind: "boolean",
        brief: "Compare the installed version with the latest release (or --version); install nothing",
        default: false,
      },
      version: { kind: "parsed", parse: String, brief: "Install a specific release (e.g. 0.2.0)", optional: true },
      force: { kind: "boolean", brief: "Reinstall the same version, or allow a downgrade", default: false },
      "dry-run": { kind: "boolean", brief: "Show what would be downloaded and replaced", default: false },
      ...formatFlags,
      ...deliverFlag,
    },
  },
  async func(this: void, flags: Flags) {
    await runCommand(async () => {
      // Reject bad output flags before anything is replaced. A webhook that fails to accept
      // the result can still fail after the upgrade.
      const format = resolveFormat(flags);
      parseDeliverTarget(flags.deliver);
      const result = await runUpgrade(defaultUpgradeDeps(), {
        check: flags.check,
        force: flags.force,
        dryRun: flags["dry-run"],
        version: flags.version,
      });
      await emit(format === "csv" ? [result] : result, flags);
    });
  },
});
