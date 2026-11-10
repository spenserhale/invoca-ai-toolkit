import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig, type SecretStore } from "@invoca-toolkit/sdk";
import {
  deleteCredentials,
  listCredentials,
  migrateCredentials,
  parseResource,
  selectCredentialKeys,
  setCredentials,
} from "../src/lib/auth.js";

function memoryStore(initial: Record<string, string> = {}): SecretStore & {
  values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    description: "memory",
    values,
    async get(name) {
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

function emptyConfig(env: Record<string, string> = {}) {
  return resolveConfig({ cwd: mkdtempSync(join(tmpdir(), "invoca-auth-")), env });
}

describe("auth helpers", () => {
  it("validates resources and --key", () => {
    expect(parseResource("OAUTH")).toBe("oauth");
    expect(() => parseResource("bogus")).toThrow("Unknown credential resource");
    expect(selectCredentialKeys("oauth", undefined)).toEqual(["INVOCA_OAUTH_TOKEN"]);
    expect(selectCredentialKeys("oauth", "invoca_oauth_token")).toEqual(["INVOCA_OAUTH_TOKEN"]);
    expect(() => selectCredentialKeys("oauth", "INVOCA_NETWORK_ID")).toThrow("not a credential");
  });

  it("stores trimmed values and flags keys that env still overrides", async () => {
    const store = memoryStore();
    const result = await setCredentials({
      resource: "oauth",
      keys: ["INVOCA_OAUTH_TOKEN"],
      readValue: async () => "  secret-value\n",
      store,
      config: emptyConfig({ INVOCA_OAUTH_TOKEN: "from-shell" }),
      dryRun: false,
    });
    expect(store.values.get("INVOCA_OAUTH_TOKEN")).toBe("secret-value");
    expect(result.credentials).toEqual([
      { key: "INVOCA_OAUTH_TOKEN", action: "stored", shadowed_by: "env" },
    ]);
    expect(JSON.stringify(result)).not.toContain("secret-value");
  });

  it("does not write on --dry-run and rejects empty input", async () => {
    const store = memoryStore();
    const dry = await setCredentials({
      resource: "oauth",
      keys: ["INVOCA_OAUTH_TOKEN"],
      readValue: async () => "v",
      store,
      config: emptyConfig(),
      dryRun: true,
    });
    expect(dry.credentials).toEqual([{ key: "INVOCA_OAUTH_TOKEN", action: "would_store" }]);
    expect(store.values.size).toBe(0);
    await expect(
      setCredentials({
        resource: "oauth",
        keys: ["INVOCA_OAUTH_TOKEN"],
        readValue: async () => "  \n",
        store,
        config: emptyConfig(),
        dryRun: false,
      }),
    ).rejects.toThrow("must not be empty");
  });

  it("lists keychain state and active source without values", async () => {
    const store = memoryStore({ INVOCA_OAUTH_TOKEN: "kc-secret" });
    const result = await listCredentials(store, emptyConfig({ INVOCA_OAUTH_TOKEN: "env-secret" }));
    expect(result.credentials).toEqual([
      { resource: "oauth", key: "INVOCA_OAUTH_TOKEN", keychain: "set", active_source: "env" },
    ]);
    expect(result.keychain_status).toBe("ok");
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("kc-secret");
    expect(serialized).not.toContain("env-secret");
  });

  it("reports unknown keychain state when the store fails", async () => {
    const fail = async (): Promise<never> => {
      throw new Error("locked");
    };
    const result = await listCredentials(
      { description: "failing", get: fail, set: fail, delete: fail },
      emptyConfig(),
    );
    expect(result.keychain_status).toBe("unavailable");
    expect(result.credentials[0]?.keychain).toBe("unknown");
  });

  it("deletes entries and reports missing ones", async () => {
    const store = memoryStore({ INVOCA_OAUTH_TOKEN: "t" });
    const first = await deleteCredentials({
      resource: "oauth",
      keys: ["INVOCA_OAUTH_TOKEN"],
      store,
      dryRun: false,
    });
    const second = await deleteCredentials({
      resource: "oauth",
      keys: ["INVOCA_OAUTH_TOKEN"],
      store,
      dryRun: false,
    });
    expect(first.credentials[0]?.action).toBe("deleted");
    expect(second.credentials[0]?.action).toBe("not_found");
  });

  it("migrates .env credentials, skips existing ones, and leaves env alone", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "invoca-migrate-"));
    const envFile = join(cwd, ".env");
    writeFileSync(envFile, "INVOCA_OAUTH_TOKEN=tok-from-file\nINVOCA_NETWORK_ID=123\n");
    const config = resolveConfig({ cwd, env: {} });

    const existing = memoryStore({ INVOCA_OAUTH_TOKEN: "already-there" });
    const skipped = await migrateCredentials({ store: existing, config, dryRun: false, overwrite: false });
    expect(skipped.credentials.map((r) => r.action)).toEqual(["skipped_exists"]);
    expect(existing.values.get("INVOCA_OAUTH_TOKEN")).toBe("already-there");

    const store = memoryStore();
    const dry = await migrateCredentials({ store, config, dryRun: true, overwrite: false });
    expect(dry.credentials.map((r) => r.action)).toEqual(["would_store"]);
    expect(store.values.size).toBe(0);

    const result = await migrateCredentials({ store, config, dryRun: false, overwrite: false });
    expect(store.values.get("INVOCA_OAUTH_TOKEN")).toBe("tok-from-file");
    expect(store.values.has("INVOCA_NETWORK_ID")).toBe(false);
    expect(result.clean_up).toEqual([envFile]);
    expect(JSON.stringify(result)).not.toContain("tok-from-file");

    const overwritten = await migrateCredentials({ store: existing, config, dryRun: false, overwrite: true });
    expect(overwritten.credentials.map((r) => r.action)).toEqual(["stored"]);

    const envOnly = memoryStore();
    const fromEnv = await migrateCredentials({
      store: envOnly,
      config: emptyConfig({ INVOCA_OAUTH_TOKEN: "from-op-run" }),
      dryRun: false,
      overwrite: false,
    });
    expect(fromEnv.credentials).toEqual([]);
    expect(envOnly.values.size).toBe(0);
  });
});
