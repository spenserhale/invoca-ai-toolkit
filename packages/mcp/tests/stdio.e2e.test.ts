import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const entry = join(import.meta.dirname, "..", "src", "index.ts");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Speak newline-delimited JSON-RPC to the stdio server and collect responses by id. */
async function rpc(
  env: Record<string, string>,
  cwd: string,
  messages: Array<Record<string, unknown>>,
  waitForId: number,
): Promise<Map<number, any>> {
  const proc = Bun.spawn({
    cmd: [process.execPath, "run", entry],
    cwd,
    env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  for (const message of messages) proc.stdin.write(`${JSON.stringify(message)}\n`);
  await proc.stdin.flush();

  const responses = new Map<number, any>();
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + 10_000;
  while (!responses.has(waitForId) && Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const parsed = JSON.parse(line);
      if (typeof parsed.id === "number") responses.set(parsed.id, parsed);
    }
  }
  proc.kill();
  await proc.exited;
  return responses;
}

describe("MCP stdio server", () => {
  it("exposes config_status and no secret-writing tool", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "invoca-mcp-"));
    dirs.push(cwd);
    const env = {
      PATH: process.env.PATH ?? "",
      HOME: cwd,
      INVOCA_KEYCHAIN: "0",
      INVOCA_OAUTH_TOKEN: "test-token-value",
    };
    const responses = await rpc(
      env,
      cwd,
      [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "test", version: "0.0.0" },
          },
        },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "config_status", arguments: {} } },
      ],
      3,
    );

    const names: string[] = responses.get(2).result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("config_status");
    expect(names.some((n) => /auth|secret|keychain/.test(n))).toBe(false);

    const text: string = responses.get(3).result.content[0].text;
    expect(text).not.toContain("test-token-value");
    const status = JSON.parse(text);
    expect(status.credentials.INVOCA_OAUTH_TOKEN).toEqual({ status: "set", source: "env" });
    expect(status.keychain.status).toBe("disabled");
  }, 15_000);
});
