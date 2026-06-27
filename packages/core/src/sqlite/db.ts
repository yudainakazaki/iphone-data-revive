import initSqlJs, { type Database } from "sql.js";

/**
 * Thin, ergonomic, read-only wrapper around a sql.js database opened from an
 * in-memory buffer. Lets plugins query decrypted SQLite files without writing
 * them to disk and without dealing with sql.js statement bookkeeping.
 */
export class SqliteDb {
  private constructor(private readonly db: Database) {}

  static async openBuffer(buf: Buffer): Promise<SqliteDb> {
    const SQL = await initSqlJs();
    return new SqliteDb(new SQL.Database(new Uint8Array(buf)));
  }

  /** List user table names. */
  tables(): string[] {
    return this.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ).map((r) => r.name);
  }

  hasTable(name: string): boolean {
    return this.tables().includes(name);
  }

  /** Run a query and return all rows as plain typed objects. */
  all<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      if (params.length) stmt.bind(params as never);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      return rows;
    } finally {
      stmt.free();
    }
  }

  close(): void {
    this.db.close();
  }
}
