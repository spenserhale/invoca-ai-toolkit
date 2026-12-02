import { writeFile, rename, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { InvocaError } from "@invoca-toolkit/sdk";
import type { OutputFormat } from "./output.js";

export const DELIVER_SCHEMES = ["stdout", "file", "webhook"] as const;
export type DeliverScheme = (typeof DELIVER_SCHEMES)[number];

export type DeliverTarget =
  | { readonly scheme: "stdout" }
  | { readonly scheme: "file"; readonly path: string }
  | { readonly scheme: "webhook"; readonly url: string };

const CONTENT_TYPES: Record<OutputFormat, string> = {
  toon: "text/toon",
  json: "application/json",
  csv: "text/csv",
};

/** Validates --deliver without delivering, so commands can reject it before doing any work. */
export function parseDeliverTarget(target: string | undefined): DeliverTarget {
  if (!target || target === "stdout") return { scheme: "stdout" };

  if (target.startsWith("file:")) {
    const path = target.slice("file:".length);
    if (!path) {
      throw new InvocaError({
        code: "E_VALIDATION",
        message: `--deliver file: requires a path (got: "${target}")`,
      });
    }
    return { scheme: "file", path };
  }

  if (target.startsWith("webhook:")) {
    const url = target.slice("webhook:".length);
    if (!url) {
      throw new InvocaError({
        code: "E_VALIDATION",
        message: `--deliver webhook: requires a URL (got: "${target}")`,
      });
    }
    return { scheme: "webhook", url };
  }

  throw new InvocaError({
    code: "E_VALIDATION",
    message: `--deliver scheme not recognized`,
    got: target,
    validValues: ["stdout", "file:<path>", "webhook:<url>"],
  });
}

export async function deliver(
  payload: string,
  target: string | undefined,
  format: OutputFormat,
): Promise<void> {
  const parsed = parseDeliverTarget(target);

  if (parsed.scheme === "stdout") {
    process.stdout.write(payload);
    if (!payload.endsWith("\n")) process.stdout.write("\n");
    return;
  }

  if (parsed.scheme === "file") {
    await mkdir(dirname(parsed.path), { recursive: true });
    const tmp = `${parsed.path}.invoca-tmp-${process.pid}`;
    await writeFile(tmp, payload);
    await rename(tmp, parsed.path);
    return;
  }

  const res = await fetch(parsed.url, {
    method: "POST",
    headers: { "Content-Type": CONTENT_TYPES[format] },
    body: payload,
  });
  if (!res.ok) {
    throw new InvocaError({
      code: "E_NETWORK",
      message: `webhook POST ${parsed.url} returned ${res.status}`,
      statusCode: res.status,
    });
  }
}
