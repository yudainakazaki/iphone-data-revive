/**
 * Generic, app-agnostic SQLite detection helpers.
 *
 * Detection is two-tier: a cheap name-based filter to pick candidates from the
 * manifest, and an authoritative magic-byte check on decrypted bytes.
 */

const SQLITE_NAME = /\.(sqlite3?|db|sqlitedb)$/i;
const SIDE_CAR = /\.(sqlite3?|db|sqlitedb)-(wal|shm|journal)$/i;

/** Cheap filter: does this relative path look like a standalone SQLite database? */
export function looksLikeSqlite(relativePath: string): boolean {
  if (SIDE_CAR.test(relativePath)) return false; // WAL/SHM/journal are not standalone DBs
  return SQLITE_NAME.test(relativePath);
}

/** Authoritative check on the decrypted file header. */
export function isSqliteBuffer(buf: Buffer): boolean {
  return buf.length >= 16 && buf.toString("ascii", 0, 16) === "SQLite format 3\u0000";
}
