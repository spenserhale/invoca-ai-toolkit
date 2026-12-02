import { createHash, randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { open, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { InvocaError } from "@invoca-toolkit/sdk";
import { CLI_VERSION } from "../version.js";

const CLI_NAME = "invoca";
const REPO = "spenserhale/invoca-ai-toolkit";
const INSTALL_COMMAND = `curl -fsSL https://raw.githubusercontent.com/${REPO}/main/scripts/install.sh | sh`;
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;

const API_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

export interface UpgradeOptions {
  readonly check: boolean;
  readonly force: boolean;
  readonly dryRun: boolean;
  readonly version?: string;
}

export type UpgradeResult =
  | { status: "checked"; current: string; latest: string; update_available: boolean }
  | { status: "up_to_date"; current: string; latest: string }
  | { status: "dry_run"; current: string; target: string; would_download: string; would_replace: string }
  | { status: "upgraded"; from: string; to: string; asset: string; path: string };

/** Everything the upgrade touches outside the process, so tests can replace it. */
export interface UpgradeDeps {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly execPath: string;
  /** Entry module path (Bun.main). Inside a compiled binary it is in Bun's embedded filesystem. */
  readonly mainPath: string;
  readonly currentVersion: string;
  readonly platform: string;
  readonly arch: string;
  readonly rename: (from: string, to: string) => Promise<void>;
  /** Progress messages. Kept off stdout so structured output stays parseable. */
  readonly progress: (message: string) => void;
}

export function defaultUpgradeDeps(): UpgradeDeps {
  return {
    // The checksum comes from the same server as the binary, so TLS is what authenticates the
    // download. Verify it even if NODE_TLS_REJECT_UNAUTHORIZED=0 is set in the environment.
    fetch: (url, init) => fetch(url, { ...init, tls: { rejectUnauthorized: true } }),
    execPath: process.execPath,
    mainPath: Bun.main,
    currentVersion: CLI_VERSION,
    platform: process.platform,
    arch: process.arch,
    rename,
    progress: (message) => void process.stderr.write(`${message}\n`),
  };
}

export function resolveAssetName(platform: string, arch: string): string | null {
  if (platform === "linux" && arch === "x64") return `${CLI_NAME}-linux-x64`;
  if (platform === "linux" && arch === "arm64") return `${CLI_NAME}-linux-arm64`;
  if (platform === "darwin" && arch === "x64") return `${CLI_NAME}-darwin-x64`;
  if (platform === "darwin" && arch === "arm64") return `${CLI_NAME}-darwin-arm64`;
  if (platform === "win32" && arch === "x64") return `${CLI_NAME}-windows-x64.exe`;
  return null;
}

/**
 * True when this code runs inside a `bun build --compile` binary, whose entry module lives in
 * Bun's embedded filesystem. From source, execPath is the Bun runtime and must never be replaced.
 */
export function isStandaloneBinary(mainPath: string): boolean {
  return mainPath.startsWith("/$bunfs/") || /^[A-Za-z]:[\\/]~BUN[\\/]/.test(mainPath);
}

interface ParsedVersion {
  readonly core: number[];
  readonly prerelease: string[];
}

function parseVersion(version: string): ParsedVersion {
  const withoutBuild = version.trim().replace(/^v/, "").split("+")[0] ?? "";
  const dash = withoutBuild.indexOf("-");
  const core = dash === -1 ? withoutBuild : withoutBuild.slice(0, dash);
  return {
    core: core.split(".").map((part) => Number(part) || 0),
    prerelease: dash === -1 ? [] : withoutBuild.slice(dash + 1).split("."),
  };
}

function compareIdentifiers(a: string, b: string): number {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) return Math.sign(Number(a) - Number(b));
  if (aNumeric) return -1;
  if (bNumeric) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Compares release versions with semver precedence: 1.0.0-rc.1 < 1.0.0. Build metadata is ignored. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < Math.max(left.core.length, right.core.length); i++) {
    const difference = (left.core[i] ?? 0) - (right.core[i] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  if (left.prerelease.length === 0 || right.prerelease.length === 0) {
    return Math.sign(right.prerelease.length - left.prerelease.length);
  }
  for (let i = 0; i < Math.max(left.prerelease.length, right.prerelease.length); i++) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    const difference = compareIdentifiers(l, r);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** 1.2.3 or v1.2.3, with an optional prerelease. Anything else would end up in a download URL. */
function parseReleaseVersion(input: string): string | null {
  return /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(input.trim())?.[1] ?? null;
}

export function normalizeVersion(input: string): string {
  const version = parseReleaseVersion(input);
  if (version === null) {
    throw new InvocaError({
      code: "E_VALIDATION",
      message: "--version must be a release version",
      got: input,
      hint: "Use a form like 0.2.0 or v0.2.0",
    });
  }
  return version;
}

function isTimeout(cause: unknown): boolean {
  return cause instanceof Error && cause.name === "TimeoutError";
}

function reinstallHint(platform: string): string {
  return platform === "win32" ? `download it again from ${RELEASES_PAGE}` : `reinstall: ${INSTALL_COMMAND}`;
}

async function request(deps: UpgradeDeps, url: string, timeoutMs: number, headers?: Record<string, string>): Promise<Response> {
  let response: Response;
  try {
    response = await deps.fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (cause) {
    const timedOut = isTimeout(cause);
    throw new InvocaError({
      code: timedOut ? "E_TIMEOUT" : "E_NETWORK",
      message: timedOut ? `Timed out requesting ${url}` : `Could not reach ${url}`,
      hint: cause instanceof Error ? cause.message : undefined,
      cause,
    });
  }
  if (response.ok) return response;
  if (response.status === 404) {
    throw new InvocaError({ code: "E_NOT_FOUND", message: `Release file not found: ${url}`, statusCode: 404 });
  }
  if (response.status === 403 || response.status === 429) {
    throw new InvocaError({
      code: "E_RATE_LIMIT",
      message: `GitHub refused the request (HTTP ${response.status})`,
      statusCode: response.status,
      hint: "GitHub limits anonymous requests; wait and retry, or pass --version to skip the lookup",
    });
  }
  throw new InvocaError({
    code: "E_NETWORK",
    message: `GitHub returned HTTP ${response.status} for ${url}`,
    statusCode: response.status,
  });
}

async function readBody<T>(url: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    const timedOut = isTimeout(cause);
    throw new InvocaError({
      code: timedOut ? "E_TIMEOUT" : "E_NETWORK",
      message: timedOut ? `Timed out downloading ${url}` : `Download interrupted: ${url}`,
      cause,
    });
  }
}

async function fetchLatestVersion(deps: UpgradeDeps): Promise<string> {
  const url = `https://api.github.com/repos/${REPO}/releases/latest`;
  const response = await request(deps, url, API_TIMEOUT_MS, { Accept: "application/vnd.github+json" });
  const text = await readBody(url, () => response.text());
  let tag: unknown;
  try {
    tag = (JSON.parse(text) as { tag_name?: unknown } | null)?.tag_name;
  } catch {
    tag = undefined;
  }
  const version = typeof tag === "string" ? parseReleaseVersion(tag) : null;
  if (version === null) {
    throw new InvocaError({
      code: "E_NETWORK",
      message: "GitHub's latest release response has no usable tag_name",
      got: typeof tag === "string" ? tag : text.slice(0, 80),
      hint: "Pass --version to pick a release",
    });
  }
  return version;
}

async function downloadVerified(deps: UpgradeDeps, url: string): Promise<Uint8Array> {
  const [binary, checksum] = await Promise.all([
    request(deps, url, DOWNLOAD_TIMEOUT_MS),
    request(deps, `${url}.sha256`, API_TIMEOUT_MS),
  ]);
  const [buffer, checksumText] = await Promise.all([
    readBody(url, () => binary.arrayBuffer()),
    readBody(`${url}.sha256`, () => checksum.text()),
  ]);
  const bytes = new Uint8Array(buffer);
  const expected = checksumText.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (!/^[0-9a-f]{64}$/.test(expected) || actual !== expected) {
    throw new InvocaError({
      code: "E_VALIDATION",
      message: "Checksum verification failed; the installed binary was not changed",
      got: actual,
      validValues: [expected || "(no checksum in the .sha256 file)"],
    });
  }
  return bytes;
}

/** Refuses a target that is not an existing regular file, e.g. Linux's "invoca (deleted)". */
function assertReplaceable(deps: UpgradeDeps): void {
  let isFile = false;
  try {
    isFile = statSync(deps.execPath).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) {
    throw new InvocaError({
      code: "E_CONFIG",
      message: "Cannot find the running binary to replace",
      got: deps.execPath,
      hint: `Another upgrade may have replaced it; run ${CLI_NAME} again, or ${reinstallHint(deps.platform)}`,
    });
  }
}

async function writeExecutable(path: string, bytes: Uint8Array): Promise<void> {
  // "wx" fails instead of following a symlink or reusing a file someone else left at this path.
  const file = await open(path, "wx", 0o755);
  try {
    await file.writeFile(bytes);
    await file.chmod(0o755);
    await file.sync();
  } finally {
    await file.close();
  }
}

/** Windows can't overwrite a running .exe but can rename it: park it, move the new one in, undo on failure. */
async function swapRunningExe(deps: UpgradeDeps, temp: string, target: string): Promise<void> {
  const parked = `${target}.old`;
  // A previous upgrade's leftover. If that binary is still running, the rename below reports it.
  await rm(parked, { force: true }).catch(() => {});
  await deps.rename(target, parked);
  try {
    await deps.rename(temp, target);
  } catch (error) {
    try {
      await deps.rename(parked, target);
    } catch {
      throw new InvocaError({
        code: "E_CONFIG",
        message: `Could not replace ${target}, and could not put the previous binary back`,
        got: error instanceof Error ? error.message : String(error),
        hint: `The previous binary is at ${parked}; rename it to ${basename(target)}`,
        cause: error,
      });
    }
    throw error;
  }
}

async function replaceBinary(deps: UpgradeDeps, bytes: Uint8Array): Promise<void> {
  const target = deps.execPath;
  const temp = join(dirname(target), `.${CLI_NAME}-upgrade-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeExecutable(temp, bytes);
    if (deps.platform === "win32") await swapRunningExe(deps, temp, target);
    else await deps.rename(temp, target);
  } catch (cause) {
    await rm(temp, { force: true }).catch(() => {});
    if (cause instanceof InvocaError) throw cause;
    throw new InvocaError({
      code: "E_CONFIG",
      message: `Could not replace ${target}`,
      got: cause instanceof Error ? cause.message : String(cause),
      hint: `Check write permission on ${dirname(target)}, or ${reinstallHint(deps.platform)}`,
      cause,
    });
  }
}

export async function runUpgrade(deps: UpgradeDeps, options: UpgradeOptions): Promise<UpgradeResult> {
  const current = deps.currentVersion;
  const requested = options.version === undefined ? undefined : normalizeVersion(options.version);

  if (options.check && options.force) {
    throw new InvocaError({
      code: "E_VALIDATION",
      message: "--check installs nothing, so it can't be combined with --force",
      hint: "Drop --check to install, or drop --force to only check",
    });
  }

  if (options.check) {
    const latest = requested ?? (await fetchLatestVersion(deps));
    return { status: "checked", current, latest, update_available: compareVersions(current, latest) < 0 };
  }

  if (!isStandaloneBinary(deps.mainPath)) {
    throw new InvocaError({
      code: "E_CONFIG",
      message: `\`${CLI_NAME} upgrade\` only works on the standalone binary`,
      got: deps.execPath,
      hint: `Running from source? Use git pull. Otherwise install the binary: ${INSTALL_COMMAND}`,
    });
  }

  const asset = resolveAssetName(deps.platform, deps.arch);
  if (!asset) {
    throw new InvocaError({
      code: "E_CONFIG",
      message: "No prebuilt binary for this platform",
      got: `${deps.platform}-${deps.arch}`,
      validValues: ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "win32-x64"],
    });
  }

  assertReplaceable(deps);

  const target = requested ?? (await fetchLatestVersion(deps));
  const comparison = compareVersions(current, target);
  if (!options.force && comparison > 0 && requested !== undefined) {
    throw new InvocaError({
      code: "E_VALIDATION",
      message: `${target} is older than the installed ${current}`,
      hint: "Pass --force to downgrade",
    });
  }
  if (!options.force && comparison >= 0) return { status: "up_to_date", current, latest: target };

  const url = `https://github.com/${REPO}/releases/download/v${target}/${asset}`;
  if (options.dryRun) {
    return { status: "dry_run", current, target, would_download: url, would_replace: deps.execPath };
  }

  deps.progress(`Downloading ${asset} ${target}...`);
  const bytes = await downloadVerified(deps, url);
  await replaceBinary(deps, bytes);
  return { status: "upgraded", from: current, to: target, asset, path: deps.execPath };
}
