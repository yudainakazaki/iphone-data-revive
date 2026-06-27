import bplist from "bplist-parser";

/**
 * Decoder for the `Files.file` BLOB in Manifest.db.
 *
 * Each blob is an NSKeyedArchiver binary plist describing one filesystem node
 * (an "MBFile"). We resolve the keyed-archiver object graph and extract the
 * fields needed for reconstruction and per-file decryption.
 */
export interface MBFile {
  /** Logical file size in bytes (0 for directories/symlinks). */
  size: number;
  /** POSIX mode; high bits encode the node type (S_IFREG / S_IFDIR / S_IFLNK). */
  mode: number;
  /** Protection class of the per-file key, if the node is an encrypted regular file. */
  protectionClass?: number;
  /** Wrapped per-file key: [4-byte class LE][40-byte wrapped key]. Needed to decrypt the blob. */
  encryptionKey?: Buffer;
  /** Symlink target, when present. */
  target?: string;
  lastModified?: number;
}

const S_IFMT = 0o170000;
export const S_IFDIR = 0o040000;
export const S_IFLNK = 0o120000;
export const S_IFREG = 0o100000;

function isUidRef(v: unknown): v is { UID: number } {
  return typeof v === "object" && v !== null && "UID" in v && typeof (v as { UID: unknown }).UID === "number";
}

/**
 * Decode an MBFile blob. Returns best-effort fields; never throws on a malformed
 * blob (returns a zero-size record) so that inventory passes are resilient.
 */
export function decodeMBFile(blob: Buffer): MBFile {
  try {
    const root = bplist.parseBuffer(blob)[0] as Record<string, unknown>;
    const objects = root["$objects"];
    if (!Array.isArray(objects)) return { size: 0, mode: 0 };

    const top = root["$top"] as Record<string, unknown> | undefined;
    const rootRef = top?.["root"];
    const startIndex = isUidRef(rootRef) ? rootRef.UID : 1;
    const file = objects[startIndex] as Record<string, unknown> | undefined;
    if (!file || typeof file !== "object") return { size: 0, mode: 0 };

    const num = (key: string): number | undefined => {
      const v = file[key];
      return typeof v === "number" ? v : undefined;
    };

    const result: MBFile = {
      size: num("Size") ?? 0,
      mode: num("Mode") ?? 0,
      protectionClass: num("ProtectionClass"),
      lastModified: num("LastModified"),
    };

    const encRef = file["EncryptionKey"];
    if (isUidRef(encRef)) {
      const encObj = objects[encRef.UID] as Record<string, unknown> | undefined;
      const data = encObj?.["NS.data"];
      if (Buffer.isBuffer(data)) result.encryptionKey = data;
    }

    const targetRef = file["Target"];
    if (isUidRef(targetRef)) {
      const t = objects[targetRef.UID];
      if (typeof t === "string") result.target = t;
    }

    return result;
  } catch {
    return { size: 0, mode: 0 };
  }
}

export function nodeType(mode: number): "file" | "directory" | "symlink" | "other" {
  switch (mode & S_IFMT) {
    case S_IFREG:
      return "file";
    case S_IFDIR:
      return "directory";
    case S_IFLNK:
      return "symlink";
    default:
      return "other";
  }
}
