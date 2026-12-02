import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bin = join(import.meta.dirname, "..", "src", "bin.ts");
const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "invoca-cli-"));
  dirs.push(dir);
  return dir;
}

/** Hermetic env: no inherited INVOCA_* values and never the real keychain. */
function cleanEnv(cwd: string): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: cwd,
    XDG_CONFIG_HOME: join(cwd, "config"),
    XDG_STATE_HOME: join(cwd, "state"),
    INVOCA_KEYCHAIN: "0",
  };
}

async function runCli(
  args: string[],
  cwd: string,
  stdinText?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn({
    cmd: [process.execPath, "run", bin, ...args],
    cwd,
    env: cleanEnv(cwd),
    stdin: stdinText === undefined ? "ignore" : new Blob([stdinText]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;
  return { code, stdout, stderr };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("CLI end-to-end", () => {
  it("lists the auth commands and INVOCA_KEYCHAIN in agent-context", async () => {
    const result = await runCli(["agent-context", "--json"], tempDir());
    expect(result.code).toBe(0);
    const context = JSON.parse(result.stdout) as {
      cli: { version: string };
      environment: Array<{ name: string }>;
      commands: Array<{ path: string[] }>;
    };
    const paths = context.commands.map((c) => c.path.join(" "));
    expect(paths).toEqual(expect.arrayContaining(["auth set", "auth list", "auth delete", "auth migrate"]));
    expect(context.environment.map((e) => e.name)).toContain("INVOCA_KEYCHAIN");
  });

  it("refuses to upgrade when running from source", async () => {
    // execPath here is the real Bun runtime. --dry-run keeps a broken guard from replacing it.
    const result = await runCli(["upgrade", "--dry-run", "--json"], tempDir());
    expect(result.code).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("error[E_CONFIG]");
    expect(result.stderr).toContain("install.sh");
  });

  it("reports keychain disabled in config show", async () => {
    const result = await runCli(["config", "show", "--json"], tempDir());
    expect(result.code).toBe(0);
    const view = JSON.parse(result.stdout) as { keychain: { status: string }; oauth_token: { source: string } };
    expect(view.keychain.status).toBe("disabled");
    expect(view.oauth_token.source).toBe("unset");
  });

  it("refuses auth set without a terminal unless --stdin is passed", async () => {
    const result = await runCli(["auth", "set", "oauth"], tempDir());
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--stdin");
  });

  it("refuses --stdin with an unknown --key", async () => {
    const result = await runCli(["auth", "set", "oauth", "--key", "INVOCA_NETWORK_ID", "--stdin"], tempDir(), "x\n");
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("INVOCA_OAUTH_TOKEN");
  });

  it("previews auth set --stdin --dry-run without writing or echoing the secret", async () => {
    const result = await runCli(
      ["auth", "set", "oauth", "--stdin", "--dry-run", "--json"],
      tempDir(),
      "dry-run-secret\n",
    );
    expect(result.code).toBe(0);
    const payload = JSON.parse(result.stdout);
    expect(payload.dry_run).toBe(true);
    expect(payload.credentials[0].action).toBe("would_store");
    expect(result.stdout + result.stderr).not.toContain("dry-run-secret");
  });

  it("rejects empty --stdin input", async () => {
    const result = await runCli(["auth", "set", "oauth", "--stdin", "--dry-run"], tempDir(), "  \n");
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("must not be empty");
  });

  it("requires --force for auth delete", async () => {
    const result = await runCli(["auth", "delete", "oauth"], tempDir());
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--force");
  });

  it("rejects an unknown resource for auth commands", async () => {
    const result = await runCli(["auth", "delete", "bogus", "--force"], tempDir());
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Unknown credential resource");
  });
});
