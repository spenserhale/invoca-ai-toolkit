import { afterEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { InvocaError } from "@invoca-toolkit/sdk";
import {
  compareVersions,
  isStandaloneBinary,
  normalizeVersion,
  resolveAssetName,
  runUpgrade,
  type UpgradeDeps,
  type UpgradeOptions,
} from "../src/lib/upgrade.js";
import { CLI_VERSION } from "../src/version.js";
import pkg from "../package.json" with { type: "json" };

const NEW_BINARY = Buffer.from("new-binary-bytes");
const NEW_SHA = createHash("sha256").update(NEW_BINARY).digest("hex");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    chmodSync(dir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
});

interface Routes {
  latest?: () => Response;
  binary?: () => Response;
  checksum?: () => Response;
}

function setup(routes: Routes = {}, overrides: Partial<UpgradeDeps> = {}, binaryName = "invoca") {
  const dir = mkdtempSync(join(tmpdir(), "invoca-upgrade-"));
  dirs.push(dir);
  const execPath = join(dir, binaryName);
  writeFileSync(execPath, "old-binary", { mode: 0o755 });
  const urls: string[] = [];
  const deps: UpgradeDeps = {
    fetch: async (url) => {
      urls.push(url);
      if (url.endsWith("/releases/latest")) return (routes.latest ?? (() => Response.json({ tag_name: "v0.3.0" })))();
      if (url.endsWith(".sha256")) return (routes.checksum ?? (() => new Response(`${NEW_SHA}  invoca-darwin-arm64\n`)))();
      return (routes.binary ?? (() => new Response(NEW_BINARY)))();
    },
    execPath,
    mainPath: "/$bunfs/root/invoca",
    currentVersion: "0.2.0",
    platform: "darwin",
    arch: "arm64",
    rename,
    progress: () => {},
    ...overrides,
  };
  return { deps, dir, execPath, urls };
}

function options(overrides: Partial<UpgradeOptions> = {}): UpgradeOptions {
  return { check: false, force: false, dryRun: false, ...overrides };
}

async function failure(promise: Promise<unknown>): Promise<InvocaError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof InvocaError) return error;
    throw error;
  }
  throw new Error("expected an InvocaError");
}

describe("upgrade helpers", () => {
  it("keeps CLI_VERSION in step with package.json, which upgrade compares against releases", () => {
    expect(CLI_VERSION).toBe(pkg.version);
  });

  it("compares versions numerically", () => {
    expect(compareVersions("0.2.0", "v0.2.0")).toBe(0);
    expect(compareVersions("0.2.0", "0.10.0")).toBe(-1);
    expect(compareVersions("1.0.0", "0.9.9")).toBe(1);
  });

  it("ranks prereleases below their release, in semver order", () => {
    expect(compareVersions("0.3.0-rc.1", "0.3.0")).toBe(-1);
    expect(compareVersions("0.3.0", "0.3.0-rc.1")).toBe(1);
    expect(compareVersions("0.3.0-rc.1", "0.3.0-rc.2")).toBe(-1);
    expect(compareVersions("0.3.0-rc.2", "0.3.0-rc.10")).toBe(-1);
    expect(compareVersions("0.3.0-alpha", "0.3.0-alpha.1")).toBe(-1);
    expect(compareVersions("0.3.0-alpha.1", "0.3.0-beta")).toBe(-1);
    expect(compareVersions("0.3.0-1", "0.3.0-alpha")).toBe(-1);
    expect(compareVersions("0.2.9", "0.3.0-rc.1")).toBe(-1);
    expect(compareVersions("0.3.0+build.5", "0.3.0")).toBe(0);
  });

  it("maps platforms to release asset names", () => {
    expect(resolveAssetName("darwin", "arm64")).toBe("invoca-darwin-arm64");
    expect(resolveAssetName("linux", "x64")).toBe("invoca-linux-x64");
    expect(resolveAssetName("win32", "x64")).toBe("invoca-windows-x64.exe");
    expect(resolveAssetName("freebsd", "x64")).toBeNull();
  });

  it("recognizes only a compiled binary, whatever its file name", () => {
    expect(isStandaloneBinary("/$bunfs/root/invoca-darwin-arm64")).toBe(true);
    expect(isStandaloneBinary("B:\\~BUN\\root\\invoca-windows-x64.exe")).toBe(true);
    expect(isStandaloneBinary("B:/~BUN/root/invoca-windows-x64.exe")).toBe(true);
    expect(isStandaloneBinary("/home/u/invoca-ai-toolkit/packages/cli/src/bin.ts")).toBe(false);
    expect(isStandaloneBinary("C:\\src\\invoca\\packages\\cli\\src\\bin.ts")).toBe(false);
  });

  it("rejects version input that is not a release version", () => {
    expect(normalizeVersion("v1.2.3")).toBe("1.2.3");
    for (const bad of ["latest", "1.2", "../../evil/1.0.0", "1.2.3/../x"]) {
      expect(() => normalizeVersion(bad)).toThrow(InvocaError);
    }
  });
});

describe("runUpgrade", () => {
  it("replaces the binary after verifying the checksum", async () => {
    const { deps, dir, execPath, urls } = setup();
    expect(await runUpgrade(deps, options())).toEqual({
      status: "upgraded",
      from: "0.2.0",
      to: "0.3.0",
      asset: "invoca-darwin-arm64",
      path: execPath,
    });
    expect(readFileSync(execPath, "utf8")).toBe("new-binary-bytes");
    expect(statSync(execPath).mode & 0o777).toBe(0o755);
    expect(readdirSync(dir)).toEqual(["invoca"]);
    expect(urls).toContain(
      "https://github.com/spenserhale/invoca-ai-toolkit/releases/download/v0.3.0/invoca-darwin-arm64",
    );
  });

  it.each([
    ["a wrong checksum", "0".repeat(64)],
    ["an empty checksum", ""],
    ["a checksum file that is not a digest", "<html>"],
  ])("keeps the installed binary on %s", async (_name, body) => {
    const { deps, dir, execPath } = setup({ checksum: () => new Response(body) });
    expect((await failure(runUpgrade(deps, options()))).code).toBe("E_VALIDATION");
    expect(readFileSync(execPath, "utf8")).toBe("old-binary");
    expect(readdirSync(dir)).toEqual(["invoca"]);
  });

  it("refuses to run from source, but still allows --check", async () => {
    // Stand-in runtime in the temp dir: a regression here must never reach a real one.
    const { deps: base, dir, urls } = setup();
    const runtime = join(dir, "bun");
    writeFileSync(runtime, "bun-runtime");
    const deps = { ...base, execPath: runtime, mainPath: join(dir, "src", "bin.ts") };
    expect((await failure(runUpgrade(deps, options()))).code).toBe("E_CONFIG");
    expect(urls).toEqual([]);
    expect(readFileSync(runtime, "utf8")).toBe("bun-runtime");
    expect(await runUpgrade(deps, options({ check: true }))).toEqual({
      status: "checked",
      current: "0.2.0",
      latest: "0.3.0",
      update_available: true,
    });
  });

  it("--check and --dry-run never download or write", async () => {
    const { deps, execPath, urls } = setup();
    await runUpgrade(deps, options({ check: true }));
    const preview = await runUpgrade(deps, options({ dryRun: true }));
    expect(preview).toMatchObject({ status: "dry_run", target: "0.3.0", would_replace: execPath });
    expect(urls.every((url) => url.endsWith("/releases/latest"))).toBe(true);
    expect(readFileSync(execPath, "utf8")).toBe("old-binary");
  });

  it("does nothing when already current, and reinstalls with --force", async () => {
    const { deps, execPath } = setup({ latest: () => Response.json({ tag_name: "v0.2.0" }) });
    expect(await runUpgrade(deps, options())).toEqual({ status: "up_to_date", current: "0.2.0", latest: "0.2.0" });
    expect(readFileSync(execPath, "utf8")).toBe("old-binary");
    expect(await runUpgrade(deps, options({ force: true }))).toMatchObject({ status: "upgraded", to: "0.2.0" });
    expect(readFileSync(execPath, "utf8")).toBe("new-binary-bytes");
  });

  it("installs a requested version without the lookup, and needs --force to downgrade", async () => {
    const { deps, urls } = setup();
    expect((await failure(runUpgrade(deps, options({ version: "0.1.1" })))).code).toBe("E_VALIDATION");
    expect(urls).toEqual([]);
    expect(await runUpgrade(deps, options({ version: "v0.1.1", force: true }))).toMatchObject({ to: "0.1.1" });
    expect(urls.some((url) => url.endsWith("/releases/latest"))).toBe(false);
  });

  it.each([
    [404, "E_NOT_FOUND"],
    [403, "E_RATE_LIMIT"],
    [429, "E_RATE_LIMIT"],
    [500, "E_NETWORK"],
  ])("maps HTTP %i to %s", async (status, code) => {
    const { deps } = setup({ latest: () => new Response("", { status }) });
    expect((await failure(runUpgrade(deps, options()))).code).toBe(code as InvocaError["code"]);
  });

  it("maps connection failures and timeouts", async () => {
    const offline = setup({}, { fetch: async () => { throw new TypeError("fetch failed"); } });
    expect((await failure(runUpgrade(offline.deps, options()))).code).toBe("E_NETWORK");
    const slow = setup({}, { fetch: async () => { throw new DOMException("timed out", "TimeoutError"); } });
    expect((await failure(runUpgrade(slow.deps, options()))).code).toBe("E_TIMEOUT");
  });

  it("rejects an unsupported platform before any request", async () => {
    const { deps, urls } = setup({}, { platform: "freebsd" });
    expect((await failure(runUpgrade(deps, options()))).code).toBe("E_CONFIG");
    expect(urls).toEqual([]);
  });

  it("reports a directory it cannot write to and leaves the binary alone", async () => {
    const { deps, dir, execPath } = setup();
    chmodSync(dir, 0o555);
    const error = await failure(runUpgrade(deps, options()));
    expect(error.code).toBe("E_CONFIG");
    expect(error.hint).toContain("install.sh");
    chmodSync(dir, 0o755);
    expect(readFileSync(execPath, "utf8")).toBe("old-binary");
    expect(readdirSync(dir)).toEqual(["invoca"]);
  });

  it("parks the running .exe on Windows", async () => {
    const { deps, execPath } = setup({}, { platform: "win32", arch: "x64" });
    writeFileSync(`${execPath}.old`, "older-binary");
    expect(await runUpgrade(deps, options())).toMatchObject({ asset: "invoca-windows-x64.exe" });
    expect(readFileSync(execPath, "utf8")).toBe("new-binary-bytes");
    expect(readFileSync(`${execPath}.old`, "utf8")).toBe("old-binary");
    expect(existsSync(execPath)).toBe(true);
  });

  it("upgrades a renamed binary, such as the Windows download name", async () => {
    const { deps, execPath } = setup({}, { platform: "win32", arch: "x64" }, "invoca-windows-x64.exe");
    expect(await runUpgrade(deps, options())).toMatchObject({ status: "upgraded", path: execPath });
    expect(readFileSync(execPath, "utf8")).toBe("new-binary-bytes");
  });

  it("refuses a binary path that no longer exists, before any request", async () => {
    const { deps, dir, urls } = setup();
    const gone = join(dir, "invoca (deleted)");
    expect((await failure(runUpgrade({ ...deps, execPath: gone }, options()))).code).toBe("E_CONFIG");
    expect(urls).toEqual([]);
    expect(readdirSync(dir)).toEqual(["invoca"]);
  });

  it("moves a prerelease to its stable release", async () => {
    const { deps, execPath } = setup({}, { currentVersion: "0.3.0-rc.1" });
    expect(await runUpgrade(deps, options())).toMatchObject({ status: "upgraded", from: "0.3.0-rc.1", to: "0.3.0" });
    expect(readFileSync(execPath, "utf8")).toBe("new-binary-bytes");
  });

  it("rejects --check with --force before any request", async () => {
    const { deps, urls } = setup();
    expect((await failure(runUpgrade(deps, options({ check: true, force: true })))).code).toBe("E_VALIDATION");
    expect(urls).toEqual([]);
  });

  it.each([
    ["HTML", () => new Response("<html>")],
    ["null", () => Response.json(null)],
    ["a tag that is not a version", () => Response.json({ tag_name: "nightly" })],
  ])("reports a latest-release response that is %s as E_NETWORK", async (_name, latest) => {
    const { deps } = setup({ latest });
    expect((await failure(runUpgrade(deps, options({ check: true })))).code).toBe("E_NETWORK");
  });

  it("maps a download that stalls mid-body to E_TIMEOUT and keeps the binary", async () => {
    const stalled = {
      ok: true,
      status: 200,
      arrayBuffer: async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
    } as unknown as Response;
    const { deps, dir, execPath } = setup({ binary: () => stalled });
    expect((await failure(runUpgrade(deps, options()))).code).toBe("E_TIMEOUT");
    expect(readFileSync(execPath, "utf8")).toBe("old-binary");
    expect(readdirSync(dir)).toEqual(["invoca"]);
  });

  it("survives two upgrades at once", async () => {
    const { deps, dir, execPath } = setup();
    const results = await Promise.all([runUpgrade(deps, options()), runUpgrade(deps, options())]);
    expect(results.map((result) => result.status)).toEqual(["upgraded", "upgraded"]);
    expect(readFileSync(execPath, "utf8")).toBe("new-binary-bytes");
    expect(readdirSync(dir)).toEqual(["invoca"]);
  });

  it("points Windows users at the releases page, not install.sh", async () => {
    const { deps, dir, execPath } = setup({}, { platform: "win32", arch: "x64" });
    chmodSync(dir, 0o555);
    const error = await failure(runUpgrade(deps, options()));
    chmodSync(dir, 0o755);
    expect(error.code).toBe("E_CONFIG");
    expect(error.hint).toContain("releases/latest");
    expect(error.hint).not.toContain("install.sh");
    expect(readFileSync(execPath, "utf8")).toBe("old-binary");
  });

  it("puts the running .exe back when Windows refuses the new one", async () => {
    let calls = 0;
    const flaky = async (from: string, to: string) => {
      calls++;
      if (calls === 2) throw new Error("EBUSY: resource busy or locked");
      await rename(from, to);
    };
    const { deps, dir, execPath } = setup({}, { platform: "win32", arch: "x64", rename: flaky });
    const error = await failure(runUpgrade(deps, options()));
    expect(error.code).toBe("E_CONFIG");
    expect(error.got).toContain("EBUSY");
    expect(readFileSync(execPath, "utf8")).toBe("old-binary");
    expect(readdirSync(dir)).toEqual(["invoca"]);
  });

  it("says where the old .exe is when it can't be put back", async () => {
    let calls = 0;
    const broken = async (from: string, to: string) => {
      calls++;
      if (calls >= 2) throw new Error("EPERM: operation not permitted");
      await rename(from, to);
    };
    const { deps, dir, execPath } = setup({}, { platform: "win32", arch: "x64", rename: broken });
    const error = await failure(runUpgrade(deps, options()));
    expect(error.code).toBe("E_CONFIG");
    expect(error.hint).toContain(`${execPath}.old`);
    expect(readFileSync(`${execPath}.old`, "utf8")).toBe("old-binary");
    expect(readdirSync(dir)).toEqual(["invoca.old"]);
  });
});
