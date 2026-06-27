import { readFileSync } from "node:fs";
// bplist-parser has no bundled types; treat its output as unknown and narrow ourselves.
import bplist from "bplist-parser";

/**
 * Read an Apple property list (binary or XML) and return the root object.
 *
 * `Manifest.plist` / `Status.plist` are binary plists; `Info.plist` is XML.
 * bplist-parser handles binary; for XML we fall back to a tiny check and parse.
 */
export function readPlistFile(path: string): unknown {
  const buf = readFileSync(path);
  return readPlistBuffer(buf);
}

export function readPlistBuffer(buf: Buffer): unknown {
  const magic = buf.toString("ascii", 0, 6);
  if (magic === "bplist") {
    const parsed = bplist.parseBuffer(buf) as unknown[];
    return parsed[0];
  }
  // XML plist — bplist-parser cannot handle it; do a minimal parse for the few
  // scalar values we need. For richer XML needs, swap in a full plist library.
  throw new Error(
    "readPlistBuffer: XML plist parsing is not implemented in core yet (only binary plists are required for decryption).",
  );
}

/** Narrow an unknown plist root to a record. */
export function asDict(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  throw new Error("Expected a plist dictionary");
}
