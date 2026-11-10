import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { InvocaError } from "./errors.js";
import {
  bunSecretStore,
  CREDENTIAL_KEYS,
  readKeychainValues,
  type KeychainStatus,
  type SecretStore,
} from "./secrets.js";

export const BaseUrlOverridesSchema = z
  .object({
    pnapi: z.string().url().optional(),
    signal: z.string().url().optional(),
    transactions: z.string().url().optional(),
    ringPool: z.string().url().optional(),
  })
  .default({});

export const RoleSchema = z.enum(["advertiser", "network", "affiliate"]);
export type Role = z.infer<typeof RoleSchema>;

export const InvocaConfigSchema = z.object({
  oauthToken: z.string().min(1).optional(),
  network: z
    .string()
    .min(1)
    .regex(/^[a-z0-9-]+$/, "network subdomain must be lowercase alphanumeric or hyphens")
    .default("invoca"),
  baseUrlOverrides: BaseUrlOverridesSchema,
  timeoutMs: z.number().int().positive().default(30_000),
  userAgent: z.string().min(1).default("invoca-toolkit"),
  role: RoleSchema.optional(),
  advertiserId: z.string().min(1).optional(),
  networkId: z.string().min(1).optional(),
  affiliateId: z.string().min(1).optional(),
});

export type InvocaConfig = z.infer<typeof InvocaConfigSchema>;
export type BaseUrlOverrides = z.infer<typeof BaseUrlOverridesSchema>;

export interface ResolveConfigInput {
  oauthToken?: string;
  network?: string;
  baseUrlOverrides?: BaseUrlOverrides;
  timeoutMs?: number;
  userAgent?: string;
  role?: Role;
  advertiserId?: string;
  networkId?: string;
  affiliateId?: string;
  env?: Record<string, string | undefined>;
  /**
   * Directory to search (upwards) for `.env` files. Defaults to
   * process.cwd(). When `env` is passed explicitly and `cwd` is not, no
   * `.env` files are read, so tests stay hermetic.
   */
  cwd?: string;
  /** Credentials already read from the OS keychain; see loadConfig(). */
  keychainValues?: Record<string, string>;
  /** Keychain lookup status to report; defaults to disabled. */
  keychain?: KeychainState;
}

export interface LoadConfigInput
  extends Omit<ResolveConfigInput, "keychainValues" | "keychain"> {
  /** Store to read credentials from. Defaults to the OS keychain; pass null to skip it. */
  secretStore?: SecretStore | null;
}

export interface KeychainState {
  status: KeychainStatus;
  error?: string;
}

/** InvocaConfig plus where each value came from. */
export type ResolvedConfig = InvocaConfig & {
  /** Env var name -> "env" | "envfile:<path>" for every INVOCA_* var that was set. */
  sources: Record<string, string>;
  /**
   * Credential env name -> winning source: "override" (explicit input such
   * as a profile), "env", "envfile:<path>", "keychain", or "missing".
   */
  credentialSources: Record<string, string>;
  /** Whether the OS keychain was consulted for credentials. */
  keychain: KeychainState;
  /** .env files that were read, farthest first. */
  envFiles: string[];
};

type Env = Record<string, string | undefined>;

interface EnvFileData {
  files: string[];
  values: Env;
  sources: Record<string, string>;
}

const NO_ENV_FILES: EnvFileData = { files: [], values: {}, sources: {} };

function envFilesFor(overrides: { env?: Env; cwd?: string }): EnvFileData {
  if (overrides.env && overrides.cwd === undefined) return NO_ENV_FILES;
  return readEnvFiles(resolve(overrides.cwd ?? process.cwd()));
}

function nonEmpty(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

/**
 * Resolve config synchronously from explicit input, the process environment,
 * the nearest `.env` files, and keychain values the caller already read.
 * Precedence: explicit input > process env > nearest .env > keychain > default.
 */
export function resolveConfig(overrides: ResolveConfigInput = {}): ResolvedConfig {
  const env = overrides.env ?? process.env;
  const envFile = envFilesFor(overrides);
  const sources: Record<string, string> = {};

  const read = (name: string): string | undefined => {
    const fromProcess = env[name];
    const fromFile = envFile.values[name];
    if (nonEmpty(fromProcess)) {
      // Bun auto-loads the cwd .env into process.env; label it as the file.
      sources[name] =
        fromFile === fromProcess ? `envfile:${envFile.sources[name] ?? "unknown"}` : "env";
      return fromProcess;
    }
    if (nonEmpty(fromFile)) {
      sources[name] = `envfile:${envFile.sources[name] ?? "unknown"}`;
      return fromFile;
    }
    return undefined;
  };

  const credentialSources: Record<string, string> = {};
  const credential = (name: string, explicit: string | undefined): string | undefined => {
    if (nonEmpty(explicit)) {
      credentialSources[name] = "override";
      return explicit;
    }
    const fromEnv = read(name);
    if (fromEnv !== undefined) {
      credentialSources[name] = sources[name] ?? "env";
      return fromEnv.trim();
    }
    const fromKeychain = overrides.keychainValues?.[name];
    if (nonEmpty(fromKeychain)) {
      credentialSources[name] = "keychain";
      return fromKeychain.trim();
    }
    credentialSources[name] = "missing";
    return undefined;
  };

  const overridesFromEnv: BaseUrlOverrides = {
    pnapi: read("INVOCA_BASE_URL_PNAPI"),
    signal: read("INVOCA_BASE_URL_SIGNAL"),
    transactions: read("INVOCA_BASE_URL_TRANSACTIONS"),
    ringPool: read("INVOCA_BASE_URL_RINGPOOL"),
  };

  const timeoutRaw = read("INVOCA_TIMEOUT_MS");
  const merged = {
    oauthToken: credential("INVOCA_OAUTH_TOKEN", overrides.oauthToken),
    network: overrides.network ?? read("INVOCA_NETWORK"),
    baseUrlOverrides: {
      ...overridesFromEnv,
      ...overrides.baseUrlOverrides,
    },
    timeoutMs: overrides.timeoutMs ?? (timeoutRaw ? Number(timeoutRaw) : undefined),
    userAgent: overrides.userAgent ?? read("INVOCA_USER_AGENT"),
    role: overrides.role ?? read("INVOCA_ROLE"),
    advertiserId: overrides.advertiserId ?? read("INVOCA_ADVERTISER_ID"),
    networkId: overrides.networkId ?? read("INVOCA_NETWORK_ID"),
    affiliateId: overrides.affiliateId ?? read("INVOCA_AFFILIATE_ID"),
  };

  const cleaned = Object.fromEntries(
    Object.entries(merged).filter(([, v]) => v !== undefined),
  );

  const parsed = InvocaConfigSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new InvocaError({
      code: "E_CONFIG",
      message: `Invalid configuration: ${parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")}`,
    });
  }
  return {
    ...parsed.data,
    sources,
    credentialSources,
    keychain: overrides.keychain ?? { status: "disabled" },
    envFiles: envFile.files,
  };
}

/**
 * resolveConfig() plus the OS keychain. Only credentials that explicit
 * input, the process environment, and .env files did not supply are looked
 * up, so an explicit token never triggers a keychain prompt. Set
 * INVOCA_KEYCHAIN=0 to skip the lookup entirely.
 */
export async function loadConfig(options: LoadConfigInput = {}): Promise<ResolvedConfig> {
  const { secretStore, ...resolveOptions } = options;
  const env = resolveOptions.env ?? process.env;
  const envFile = envFilesFor(resolveOptions);
  const keychainSwitch = env.INVOCA_KEYCHAIN ?? envFile.values.INVOCA_KEYCHAIN;
  const disabled =
    secretStore === null ||
    ["0", "false", "no", "off"].includes((keychainSwitch ?? "").trim().toLowerCase());
  if (disabled) {
    return resolveConfig({ ...resolveOptions, keychain: { status: "disabled" } });
  }

  const explicit: Record<string, string | undefined> = {
    INVOCA_OAUTH_TOKEN: resolveOptions.oauthToken,
  };
  const missing = CREDENTIAL_KEYS.filter(
    (name) => !nonEmpty(explicit[name]) && !nonEmpty(env[name]) && !nonEmpty(envFile.values[name]),
  );
  if (missing.length === 0) {
    return resolveConfig({ ...resolveOptions, keychain: { status: "ok" } });
  }
  const result = await readKeychainValues(secretStore ?? bunSecretStore(), missing);
  return resolveConfig({
    ...resolveOptions,
    keychainValues: result.values,
    keychain: result.error
      ? { status: result.status, error: result.error }
      : { status: result.status },
  });
}

function readEnvFiles(cwd: string): EnvFileData {
  const files: string[] = [];
  let current = cwd;
  while (true) {
    const candidate = join(current, ".env");
    if (existsSync(candidate)) files.push(candidate);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  // Nearest .env wins, so apply parent files first.
  files.reverse();

  const values: Env = {};
  const sources: Record<string, string> = {};
  for (const file of files) {
    for (const [key, value] of Object.entries(parseEnvFile(file))) {
      values[key] = value;
      sources[key] = file;
    }
  }
  return { files, values, sources };
}

function parseEnvFile(path: string): Env {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  const values: Env = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const unexported = line.startsWith("export ") ? line.slice("export ".length).trim() : line;
    const equals = unexported.indexOf("=");
    if (equals <= 0) continue;
    const key = unexported.slice(0, equals).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = unexported.slice(equals + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else if (value.startsWith("#")) {
      value = "";
    } else {
      const comment = value.indexOf(" #");
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    values[key] = value.replace(/\\n/g, "\n");
  }
  return values;
}

export function hostFor(
  family: "ringPool" | "pnapi" | "signal" | "transactions",
  config: InvocaConfig,
): string {
  const override = config.baseUrlOverrides[family];
  if (override) return override;
  switch (family) {
    case "ringPool":
      return `https://${config.network}.invoca.net`;
    case "pnapi":
      return "https://pnapi.invoca.net";
    case "signal":
      return "https://invoca.net";
    case "transactions":
      return `https://${config.network}.invoca.net`;
  }
}

export function roleIdFor(role: Role, config: InvocaConfig): string | undefined {
  switch (role) {
    case "advertiser":
      return config.advertiserId;
    case "network":
      return config.networkId;
    case "affiliate":
      return config.affiliateId;
  }
}

export function envVarForRoleId(role: Role): string {
  switch (role) {
    case "advertiser":
      return "INVOCA_ADVERTISER_ID";
    case "network":
      return "INVOCA_NETWORK_ID";
    case "affiliate":
      return "INVOCA_AFFILIATE_ID";
  }
}

export function requireOauthToken(config: InvocaConfig): string {
  if (!config.oauthToken) {
    throw new InvocaError({
      code: "E_CONFIG",
      message:
        "Missing oauthToken. Store it with `invoca auth set oauth`, set INVOCA_OAUTH_TOKEN, or pass oauthToken to loadConfig().",
      hint: "Get a token from your Invoca account settings, then run `invoca auth set oauth` (hidden prompt) or pipe it: ... | invoca auth set oauth --stdin",
    });
  }
  return config.oauthToken;
}
