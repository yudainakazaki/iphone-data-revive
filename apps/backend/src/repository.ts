import { basename, extname } from "node:path";
import {
  BackupManifest,
  SqliteDb,
  looksLikeSqlite,
  isSqliteBuffer,
  createLogger,
  type Logger,
  type ManifestFileRow,
} from "@idr/core";

export interface DbSummary {
  fileID: string;
  domain: string;
  app: string | null;
  path: string;
  name: string;
  sizeBytes: number;
}

export interface ColumnInfo {
  name: string;
  type: string;
}

export interface TableInfo {
  name: string;
  rowCount: number;
  columns: ColumnInfo[];
  /** Set when the bundled SQLite engine cannot read this table (e.g. RTREE/FTS virtual tables). */
  error?: string;
}

export interface TablePage {
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
  limit: number;
  offset: number;
}

const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".tiff": "image/tiff",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
  ".m4a": "audio/mp4",
  ".caf": "audio/x-caf",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".plist": "application/xml",
};

/** JSON-safe cell value: BLOBs become a descriptor; bigints become strings. */
function sanitizeValue(v: unknown): unknown {
  if (v instanceof Uint8Array) {
    // Show small blobs as a hex preview; large ones as a size descriptor.
    const preview = Buffer.from(v.subarray(0, 24)).toString("hex");
    return { $blob: v.length, preview: v.length ? `0x${preview}${v.length > 24 ? "…" : ""}` : "" };
  }
  if (typeof v === "bigint") return v.toString();
  return v;
}

function sanitizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = sanitizeValue(v);
  return out;
}

/**
 * Read-only data access over a decrypted backup: enumerate databases, inspect
 * schemas, page through table rows, and stream decrypted files for restore.
 */
export class BackupRepository {
  private readonly rowsById = new Map<string, ManifestFileRow>();
  private readonly databases = new Map<string, DbSummary>();
  private readonly openDbs = new Map<string, SqliteDb>();

  private constructor(
    private readonly manifest: BackupManifest,
    private readonly log: Logger,
  ) {}

  static async open(backupRoot: string, password: string): Promise<BackupRepository> {
    const log = createLogger("backend:repo");
    const manifest = await BackupManifest.open(backupRoot, password, { log: log.child("core") });
    const repo = new BackupRepository(manifest, log);

    for (const row of manifest.files()) {
      if (row.type !== "file") continue;
      repo.rowsById.set(row.fileID, row);
      if (looksLikeSqlite(row.relativePath)) {
        repo.databases.set(row.fileID, {
          fileID: row.fileID,
          domain: row.domain,
          app: row.parsedDomain.bundleId ?? null,
          path: row.relativePath,
          name: basename(row.relativePath),
          sizeBytes: row.size,
        });
      }
    }
    log.info("Repository ready", {
      files: repo.rowsById.size,
      databaseCandidates: repo.databases.size,
    });
    return repo;
  }

  get device() {
    return this.manifest.info.device;
  }

  overview() {
    const byApp = new Map<string, number>();
    for (const db of this.databases.values()) {
      const key = db.app ?? db.domain;
      byApp.set(key, (byApp.get(key) ?? 0) + 1);
    }
    return {
      device: this.manifest.info.device,
      totals: { files: this.rowsById.size, databases: this.databases.size },
    };
  }

  listDatabases(query?: string): DbSummary[] {
    let list = [...this.databases.values()];
    if (query) {
      const q = query.toLowerCase();
      list = list.filter(
        (d) => d.path.toLowerCase().includes(q) || d.domain.toLowerCase().includes(q) || (d.app ?? "").toLowerCase().includes(q),
      );
    }
    return list.sort((a, b) => b.sizeBytes - a.sizeBytes);
  }

  private async db(fileID: string): Promise<SqliteDb> {
    const cached = this.openDbs.get(fileID);
    if (cached) return cached;
    const row = this.rowsById.get(fileID);
    if (!row) throw new HttpError(404, `Unknown fileID ${fileID}`);
    const buf = this.manifest.extractFile(row);
    if (!isSqliteBuffer(buf)) {
      throw new HttpError(415, `${row.relativePath} is not a valid SQLite database`);
    }
    const opened = await SqliteDb.openBuffer(buf);
    this.openDbs.set(fileID, opened);
    return opened;
  }

  async schema(fileID: string): Promise<{ database: DbSummary; tables: TableInfo[] }> {
    const summary = this.databases.get(fileID);
    if (!summary) throw new HttpError(404, `Not a known database: ${fileID}`);
    const db = await this.db(fileID);
    const tables: TableInfo[] = [];
    for (const name of db.tables()) {
      // Tables backed by unavailable modules (RTREE/FTS in the default sql.js
      // build) throw on access. We report them honestly instead of failing the
      // whole database.
      try {
        const cols = db.all<{ name: string; type: string }>(`PRAGMA table_info(${quoteIdent(name)})`);
        const rowCount = (db.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${quoteIdent(name)}`)[0]?.n ?? 0) as number;
        tables.push({ name, rowCount, columns: cols.map((c) => ({ name: c.name, type: c.type })) });
      } catch (err) {
        tables.push({
          name,
          rowCount: -1,
          columns: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { database: summary, tables: tables.sort((a, b) => b.rowCount - a.rowCount) };
  }

  async table(fileID: string, table: string, limit: number, offset: number): Promise<TablePage> {
    const db = await this.db(fileID);
    if (!db.tables().includes(table)) throw new HttpError(404, `No such table: ${table}`);
    const lim = Math.min(Math.max(limit, 1), 500);
    const off = Math.max(offset, 0);
    const total = (db.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`)[0]?.n ?? 0) as number;
    const rows = db.all<Record<string, unknown>>(
      `SELECT * FROM ${quoteIdent(table)} LIMIT ${lim} OFFSET ${off}`,
    );
    const columns = rows.length ? Object.keys(rows[0]!) : [];
    return { columns, rows: rows.map(sanitizeRow), total, limit: lim, offset: off };
  }

  file(fileID: string): { bytes: Buffer; contentType: string; name: string } {
    const row = this.rowsById.get(fileID);
    if (!row) throw new HttpError(404, `Unknown fileID ${fileID}`);
    const bytes = this.manifest.extractFile(row);
    const ext = extname(row.relativePath).toLowerCase();
    return { bytes, contentType: MIME[ext] ?? "application/octet-stream", name: basename(row.relativePath) };
  }
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Safely quote a SQLite identifier (table/column name). */
function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
