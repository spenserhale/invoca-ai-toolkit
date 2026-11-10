import { CREDENTIAL_RESOURCES } from "@invoca-toolkit/sdk";

export interface AuthOutputFlags {
  readonly toon: boolean;
  readonly json: boolean;
  readonly csv: boolean;
  readonly deliver?: string;
}

export const resourcePositional = {
  kind: "tuple",
  parameters: [
    {
      brief: `Credential resource: ${CREDENTIAL_RESOURCES.join(", ")} (oauth = INVOCA_OAUTH_TOKEN)`,
      parse: String,
      placeholder: "resource",
    },
  ],
} as const;

export const keyFlag = {
  key: {
    kind: "parsed",
    parse: String,
    brief: "Only this credential (env var name); default: every key the resource uses",
    optional: true,
  },
} as const;

export const dryRunFlag = {
  "dry-run": {
    kind: "boolean",
    brief: "Validate and report what would change without touching the keychain",
    default: false,
  },
} as const;
