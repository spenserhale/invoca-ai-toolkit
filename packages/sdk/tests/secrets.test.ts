import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, resolveConfig } from "../src/config.js";
import { readKeychainValues, type SecretStore } from "../src/secrets.js";

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "invoca-secrets-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function memoryStore(initial: Record<string, string> = {}): SecretStore & { requested: string[] } {
  const values = new Map(Object.entries(initial));
  const requested: string[] = [];
  return {
    description: "memory",
    requested,
    async get(name) {
      requested.push(name);
      return values.get(name) ?? null;
    },
    async set(name, value) {
      values.set(name, value);
    },
    async delete(name) {
      return values.delete(name);
    },
  };
}

function failingStore(): SecretStore {
  const fail = async (): Promise<never> => {
    throw new Error("no secret service");
  };
  return { description: "failing", get: fail, set: fail, delete: fail };
}

describe("keychain credential resolution", () => {
  it("resolves the token from the keychain when env and .env are empty", async () => {
    const config = await loadConfig({
      cwd: tempDir(),
      env: {},
      secretStore: memoryStore({ INVOCA_OAUTH_TOKEN: "from-keychain" }),
    });
    expect(config.oauthToken).toBe("from-keychain");
    expect(config.credentialSources.INVOCA_OAUTH_TOKEN).toBe("keychain");
    expect(config.keychain.status).toBe("ok");
  });

  it("ranks explicit input > process env > .env > keychain", () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, ".env"), "INVOCA_OAUTH_TOKEN=from-env-file\n");
    const keychainValues = { INVOCA_OAUTH_TOKEN: "from-keychain" };

    const explicit = resolveConfig({
      cwd,
      oauthToken: "from-profile",
      env: { INVOCA_OAUTH_TOKEN: "from-process" },
      keychainValues,
    });
    expect(explicit.oauthToken).toBe("from-profile");
    expect(explicit.credentialSources.INVOCA_OAUTH_TOKEN).toBe("override");

    const fromEnv = resolveConfig({ cwd, env: { INVOCA_OAUTH_TOKEN: "from-process" }, keychainValues });
    expect(fromEnv.oauthToken).toBe("from-process");
    expect(fromEnv.credentialSources.INVOCA_OAUTH_TOKEN).toBe("env");

    const fromFile = resolveConfig({ cwd, env: {}, keychainValues });
    expect(fromFile.oauthToken).toBe("from-env-file");
    expect(fromFile.credentialSources.INVOCA_OAUTH_TOKEN).toBe(`envfile:${join(cwd, ".env")}`);

    const fromKeychain = resolveConfig({ cwd: tempDir(), env: {}, keychainValues });
    expect(fromKeychain.oauthToken).toBe("from-keychain");
    expect(fromKeychain.credentialSources.INVOCA_OAUTH_TOKEN).toBe("keychain");
  });

  it("labels a process env value that Bun auto-loaded from .env as the file", () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, ".env"), "INVOCA_OAUTH_TOKEN=same\nINVOCA_NETWORK=acme\n");
    const config = resolveConfig({ cwd, env: { INVOCA_OAUTH_TOKEN: "same" } });
    expect(config.credentialSources.INVOCA_OAUTH_TOKEN).toBe(`envfile:${join(cwd, ".env")}`);
    expect(config.network).toBe("acme");
  });

  it("does not read .env files when env is passed without cwd", () => {
    const config = resolveConfig({ env: {} });
    expect(config.envFiles).toEqual([]);
    expect(config.credentialSources.INVOCA_OAUTH_TOKEN).toBe("missing");
  });

  it("only asks the keychain for credentials env and .env did not supply", async () => {
    const cwd = tempDir();
    const fromEnv = memoryStore();
    await loadConfig({ cwd, env: { INVOCA_OAUTH_TOKEN: "x" }, secretStore: fromEnv });
    expect(fromEnv.requested).toEqual([]);

    writeFileSync(join(cwd, ".env"), "INVOCA_OAUTH_TOKEN=from-file\n");
    const fromFile = memoryStore();
    await loadConfig({ cwd, env: {}, secretStore: fromFile });
    expect(fromFile.requested).toEqual([]);

    const fromProfile = memoryStore();
    await loadConfig({ cwd: tempDir(), env: {}, oauthToken: "p", secretStore: fromProfile });
    expect(fromProfile.requested).toEqual([]);

    const missing = memoryStore();
    await loadConfig({ cwd: tempDir(), env: {}, secretStore: missing });
    expect(missing.requested).toEqual(["INVOCA_OAUTH_TOKEN"]);
  });

  it("skips the keychain when INVOCA_KEYCHAIN=0 (process env or .env)", async () => {
    const store = memoryStore({ INVOCA_OAUTH_TOKEN: "from-keychain" });
    const config = await loadConfig({ cwd: tempDir(), env: { INVOCA_KEYCHAIN: "0" }, secretStore: store });
    expect(store.requested).toHaveLength(0);
    expect(config.oauthToken).toBeUndefined();
    expect(config.keychain.status).toBe("disabled");

    const cwd = tempDir();
    writeFileSync(join(cwd, ".env"), "INVOCA_KEYCHAIN=off\n");
    const viaFile = await loadConfig({ cwd, env: {}, secretStore: store });
    expect(store.requested).toHaveLength(0);
    expect(viaFile.keychain.status).toBe("disabled");
  });

  it("skips the keychain when secretStore is null", async () => {
    const config = await loadConfig({ cwd: tempDir(), env: {}, secretStore: null });
    expect(config.keychain.status).toBe("disabled");
  });

  it("reports an unavailable keychain without failing", async () => {
    const config = await loadConfig({
      cwd: tempDir(),
      env: { INVOCA_NETWORK: "acme" },
      secretStore: failingStore(),
    });
    expect(config.keychain.status).toBe("unavailable");
    expect(config.keychain.error).toContain("no secret service");
    expect(config.network).toBe("acme");
    expect(config.oauthToken).toBeUndefined();

    const withEnv = await loadConfig({
      cwd: tempDir(),
      env: { INVOCA_OAUTH_TOKEN: "from-process" },
      secretStore: failingStore(),
    });
    expect(withEnv.oauthToken).toBe("from-process");
  });

  it("reads keys in parallel and drops empty values", async () => {
    const result = await readKeychainValues(memoryStore({ A: "a", B: "", C: "  " }), ["A", "B", "C"]);
    expect(result).toEqual({ status: "ok", values: { A: "a" } });
  });
});
