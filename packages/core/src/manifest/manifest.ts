import { createDecipheriv } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import initSqlJs, { type Database } from "sql.js";
import { Keybag } from "../crypto/keybag.js";
import { readPlistFile, asDict } from "../plist/readPlist.js";
import { decodeMBFile, nodeType, type MBFile } from "./mbfile.js";
import { blobPath, parseDomain, reconstructedPath, type ParsedDomain } from "../fs/paths.js";
import { createLogger, type Logger } from "../logger.js";

const SQLITE_MAGIC = "SQLite format 3\u0000";

export interface BackupInfo {
  isEncrypted: boolean;
  device: {
    name?: string;
    productType?: string;
    productVersion?: string;
    buildVersion?: string;
    serialNumber?: string;
    uniqueDeviceId?: string;
  };
  manifestVersion?: string;
}

export interface ManifestFileRow {
  fileID: string;
  domain: string;
  relativePath: string;
  flags: number;
  parsedDomain: ParsedDomain;
  reconstructedPath: string;
  type: ReturnType<typeof nodeType>;
  size: number;
  mbfile: MBFile;
}

/**
 * Top-level entry point of the core: open an (encrypted) iOS backup, decrypt its
 * Manifest.db, and expose the reconstructed file index.
 *
 * Uses a pure-WASM SQLite engine (sql.js) so the project has zero native build
 * dependencies and runs in any sandbox.
 *
 *   const m = await BackupManifest.open(backupRoot, password);
 *   for (const f of m.files()) { ... }
 */
export class BackupManifest {
  private constructor(
    readonly backupRoot: string,
    readonly info: BackupInfo,
    private readonly keybag: Keybag,
    private readonly db: Database,
    private readonly log: Logger,
  ) {}

  static async open(
    backupRoot: string,
    password: string,
    opts: { decryptedManifestPath?: string; log?: Logger } = {},
  ): Promise<BackupManifest> {
    const log = opts.log ?? createLogger("core:manifest");
    log.info("Opening backup", { backupRoot });

    const manifestPlist = asDict(readPlistFile(join(backupRoot, "Manifest.plist")));
    const isEncrypted = manifestPlist["IsEncrypted"] === true || manifestPlist["IsEncrypted"] === 1;
    const lockdown = (manifestPlist["Lockdown"] as Record<string, unknown>) ?? {};

    const info: BackupInfo = {
      isEncrypted,
      manifestVersion: String(manifestPlist["Version"] ?? ""),
      device: {
        name: lockdown["DeviceName"] as string | undefined,
        productType: lockdown["ProductType"] as string | undefined,
        productVersion: lockdown["ProductVersion"] as string | undefined,
        buildVersion: lockdown["BuildVersion"] as string | undefined,
        serialNumber: lockdown["SerialNumber"] as string | undefined,
        uniqueDeviceId: lockdown["UniqueDeviceID"] as string | undefined,
      },
    };

    if (!isEncrypted) {
      throw new Error(
        "This backup is not encrypted; the encrypted code path was invoked. (Unencrypted support not implemented yet.)",
      );
    }

    const keyBagBlob = manifestPlist["BackupKeyBag"];
    const manifestKey = manifestPlist["ManifestKey"];
    if (!Buffer.isBuffer(keyBagBlob)) throw new Error("Manifest.plist missing BackupKeyBag");
    if (!Buffer.isBuffer(manifestKey)) throw new Error("Manifest.plist missing ManifestKey");

    const keybag = Keybag.parse(keyBagBlob, log.child("keybag"));
    keybag.unlockWithPassphrase(password);

    // ManifestKey = [4-byte protection class LE][40-byte wrapped AES key].
    const manifestClass = manifestKey.readUInt32LE(0);
    const wrappedManifestKey = manifestKey.subarray(4);
    const aesKey = keybag.unwrapKeyForClass(manifestClass, wrappedManifestKey);
    log.debug("Unwrapped ManifestKey", { protectionClass: manifestClass });

    const encryptedDb = readFileSync(join(backupRoot, "Manifest.db"));
    const decipher = createDecipheriv("aes-256-cbc", aesKey, Buffer.alloc(16));
    decipher.setAutoPadding(false);
    const decrypted = Buffer.concat([decipher.update(encryptedDb), decipher.final()]);

    if (decrypted.toString("ascii", 0, 16) !== SQLITE_MAGIC) {
      throw new Error(
        "Manifest.db did not decrypt to a valid SQLite database. The password is likely wrong.",
      );
    }
    log.info("Manifest.db decrypted and verified as SQLite", { bytes: decrypted.length });

    const dbPath = opts.decryptedManifestPath ?? join(backupRoot, "..", "output", "decrypted", "Manifest.db");
    mkdirSync(dirname(dbPath), { recursive: true });
    writeFileSync(dbPath, decrypted);
    log.info("Wrote decrypted Manifest.db", { path: dbPath });

    const SQL = await initSqlJs();
    const db = new SQL.Database(new Uint8Array(decrypted));
    return new BackupManifest(backupRoot, info, keybag, db, log);
  }

  /** Iterate every node in the Files table as a fully reconstructed row. */
  *files(): Generator<ManifestFileRow> {
    const stmt = this.db.prepare(
      "SELECT fileID, domain, relativePath, flags, file FROM Files ORDER BY domain, relativePath",
    );
    try {
      while (stmt.step()) {
        const raw = stmt.getAsObject() as {
          fileID: string;
          domain: string;
          relativePath: string | null;
          flags: number;
          file: Uint8Array | null;
        };
        const blob = raw.file ? Buffer.from(raw.file) : Buffer.alloc(0);
        const mbfile = decodeMBFile(blob);
        const relativePath = raw.relativePath ?? "";
        yield {
          fileID: raw.fileID,
          domain: raw.domain,
          relativePath,
          flags: raw.flags,
          parsedDomain: parseDomain(raw.domain),
          reconstructedPath: reconstructedPath(raw.domain, relativePath),
          type: nodeType(mbfile.mode),
          size: mbfile.size,
          mbfile,
        };
      }
    } finally {
      stmt.free();
    }
  }

  /** Return all rows whose reconstructed coordinates match the predicate. */
  findFiles(predicate: (row: ManifestFileRow) => boolean): ManifestFileRow[] {
    const out: ManifestFileRow[] = [];
    for (const row of this.files()) if (predicate(row)) out.push(row);
    return out;
  }

  /** All file/dir rows belonging to a given (possibly group) domain. */
  filesForDomain(domain: string): ManifestFileRow[] {
    return this.findFiles((r) => r.domain === domain);
  }

  /**
   * Decrypt and return the original bytes of a regular file.
   *
   * Per-file content is AES-256-CBC encrypted with a zero IV; the unwrapped
   * per-file key comes from the MBFile blob. The ciphertext is block-padded, so
   * we truncate to the logical Size recorded in the manifest.
   */
  extractFile(row: ManifestFileRow): Buffer {
    if (row.type !== "file") {
      throw new Error(`extractFile: ${row.reconstructedPath} is not a regular file (${row.type})`);
    }
    const key = this.unwrapFileKey(row.mbfile);
    if (!key) {
      throw new Error(
        `extractFile: no per-file encryption key for ${row.reconstructedPath} (cannot decrypt)`,
      );
    }
    const encrypted = readFileSync(this.blobPathFor(row.fileID));
    const decipher = createDecipheriv("aes-256-cbc", key, Buffer.alloc(16));
    decipher.setAutoPadding(false);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.subarray(0, row.size);
  }

  /** Decrypt a file and write it to disk (creating parent dirs). */
  extractFileTo(row: ManifestFileRow, destPath: string): void {
    mkdirSync(dirname(destPath), { recursive: true });
    writeFileSync(destPath, this.extractFile(row));
  }

  /** Total number of rows in the Files table. */
  count(): number {
    const stmt = this.db.prepare("SELECT COUNT(*) AS n FROM Files");
    try {
      stmt.step();
      const row = stmt.getAsObject() as { n: number };
      return row.n ?? 0;
    } finally {
      stmt.free();
    }
  }

  /** Absolute path to the encrypted blob backing a fileID. */
  blobPathFor(fileID: string): string {
    return blobPath(this.backupRoot, fileID);
  }

  /** Unwrap a per-file key from an MBFile encryptionKey blob. */
  unwrapFileKey(mbfile: MBFile): Buffer | undefined {
    if (!mbfile.encryptionKey || mbfile.encryptionKey.length < 0x28 + 4) return undefined;
    const protectionClass = mbfile.encryptionKey.readUInt32LE(0);
    const wrapped = mbfile.encryptionKey.subarray(4, 4 + 0x28);
    return this.keybag.unwrapKeyForClass(protectionClass, wrapped);
  }

  close(): void {
    this.db.close();
  }
}
