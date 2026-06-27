/**
 * Phase 1 / Phase 3 inventory tool.
 *
 * Decrypts Manifest.db, walks the reconstructed Files table, and produces an
 * evidence-driven inventory of:
 *   - installed applications (by domain bundle id)
 *   - SQLite databases
 *   - plist files
 *   - media files / directories
 *
 * Output:
 *   output/analysis/inventory.json   (machine-readable)
 *   stdout summary                    (human-readable)
 *
 * The backup password is read from the BACKUP_PASSWORD env var or argv[2].
 * It is never written to disk.
 */
import { fileURLToPath } from "node:url";
import { dirname, join, extname, basename } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { BackupManifest, createLogger, type ManifestFileRow } from "@idr/core";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BACKUP_ROOT = join(REPO_ROOT, "backup");

const log = createLogger("inventory");

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".gif", ".heic", ".heif", ".webp", ".bmp", ".tiff"]);
const VIDEO_EXT = new Set([".mov", ".mp4", ".m4v", ".avi", ".mkv", ".3gp"]);
const AUDIO_EXT = new Set([".m4a", ".mp3", ".aac", ".wav", ".caf", ".aiff"]);
const SQLITE_EXT = new Set([".sqlite", ".sqlitedb", ".db"]);

function isSqlite(path: string): boolean {
  const ext = extname(path).toLowerCase();
  if (SQLITE_EXT.has(ext)) return true;
  // common iOS db files without a sqlite extension
  const name = basename(path).toLowerCase();
  return name.endsWith("-wal") === false && (name.includes("sqlite") || name.includes("store.data"));
}

function mediaKind(path: string): "image" | "video" | "audio" | null {
  const ext = extname(path).toLowerCase();
  if (IMAGE_EXT.has(ext)) return "image";
  if (VIDEO_EXT.has(ext)) return "video";
  if (AUDIO_EXT.has(ext)) return "audio";
  return null;
}

interface AppInventory {
  bundleId: string;
  domains: Set<string>;
  fileCount: number;
  dirCount: number;
  totalBytes: number;
  sqliteDbs: { path: string; bytes: number }[];
  plists: number;
  media: { image: number; video: number; audio: number };
}

interface SystemDomainInventory {
  domain: string;
  fileCount: number;
  totalBytes: number;
}

async function main(): Promise<void> {
  const password = process.env.BACKUP_PASSWORD ?? process.argv[2];
  if (!password) {
    log.error("No password provided. Set BACKUP_PASSWORD or pass it as the first argument.");
    process.exit(1);
  }

  const manifest = await BackupManifest.open(BACKUP_ROOT, password, { log: log.child("core") });
  log.info("Backup opened", {
    device: manifest.info.device.name,
    ios: manifest.info.device.productVersion,
    totalFiles: manifest.count(),
  });

  const apps = new Map<string, AppInventory>();
  const systemDomains = new Map<string, SystemDomainInventory>();

  let totalFiles = 0;
  let totalDirs = 0;
  let totalBytes = 0;
  let totalSqlite = 0;
  let totalPlists = 0;
  const totalMedia = { image: 0, video: 0, audio: 0 };

  for (const row of manifest.files()) {
    classify(row, apps, systemDomains);

    if (row.type === "directory") totalDirs++;
    else if (row.type === "file") {
      totalFiles++;
      totalBytes += row.size;
      if (isSqlite(row.relativePath)) totalSqlite++;
      if (extname(row.relativePath).toLowerCase() === ".plist") totalPlists++;
      const mk = mediaKind(row.relativePath);
      if (mk) totalMedia[mk]++;
    }
  }

  const appList = [...apps.values()]
    .map((a) => ({
      bundleId: a.bundleId,
      domains: [...a.domains].sort(),
      fileCount: a.fileCount,
      dirCount: a.dirCount,
      totalBytes: a.totalBytes,
      sqliteDbs: a.sqliteDbs.sort((x, y) => y.bytes - x.bytes),
      plists: a.plists,
      media: a.media,
    }))
    .sort((a, b) => b.totalBytes - a.totalBytes);

  const systemList = [...systemDomains.values()].sort((a, b) => b.totalBytes - a.totalBytes);

  const report = {
    generatedAt: new Date().toISOString(),
    device: manifest.info.device,
    manifestVersion: manifest.info.manifestVersion,
    totals: {
      rows: manifest.count(),
      files: totalFiles,
      directories: totalDirs,
      bytes: totalBytes,
      sqliteDatabases: totalSqlite,
      plists: totalPlists,
      media: totalMedia,
      appsWithData: appList.length,
    },
    applications: appList,
    systemDomains: systemList,
  };

  const outDir = join(REPO_ROOT, "output", "analysis");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "inventory.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2));

  printSummary(report);
  log.info("Inventory written", { path: outPath });
  manifest.close();
}

function classify(
  row: ManifestFileRow,
  apps: Map<string, AppInventory>,
  systemDomains: Map<string, SystemDomainInventory>,
): void {
  const bundleId = row.parsedDomain.bundleId;
  if (bundleId) {
    let app = apps.get(bundleId);
    if (!app) {
      app = {
        bundleId,
        domains: new Set(),
        fileCount: 0,
        dirCount: 0,
        totalBytes: 0,
        sqliteDbs: [],
        plists: 0,
        media: { image: 0, video: 0, audio: 0 },
      };
      apps.set(bundleId, app);
    }
    app.domains.add(row.domain);
    if (row.type === "directory") app.dirCount++;
    else if (row.type === "file") {
      app.fileCount++;
      app.totalBytes += row.size;
      if (isSqlite(row.relativePath)) app.sqliteDbs.push({ path: row.relativePath, bytes: row.size });
      if (extname(row.relativePath).toLowerCase() === ".plist") app.plists++;
      const mk = mediaKind(row.relativePath);
      if (mk) app.media[mk]++;
    }
  } else {
    let sys = systemDomains.get(row.domain);
    if (!sys) {
      sys = { domain: row.domain, fileCount: 0, totalBytes: 0 };
      systemDomains.set(row.domain, sys);
    }
    if (row.type === "file") {
      sys.fileCount++;
      sys.totalBytes += row.size;
    }
  }
}

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function printSummary(report: {
  device: { name?: string; productType?: string; productVersion?: string };
  totals: {
    rows: number;
    files: number;
    directories: number;
    bytes: number;
    sqliteDatabases: number;
    plists: number;
    media: { image: number; video: number; audio: number };
    appsWithData: number;
  };
  applications: { bundleId: string; totalBytes: number; sqliteDbs: unknown[]; fileCount: number }[];
}): void {
  const t = report.totals;
  console.log("\n==================== iPhone Data Revive — Inventory ====================");
  console.log(`Device: ${report.device.name} (${report.device.productType}) iOS ${report.device.productVersion}`);
  console.log(
    `Files: ${t.files}  Dirs: ${t.directories}  Total size: ${mb(t.bytes)}  Manifest rows: ${t.rows}`,
  );
  console.log(
    `SQLite DBs: ${t.sqliteDatabases}  plists: ${t.plists}  images: ${t.media.image}  videos: ${t.media.video}  audio: ${t.media.audio}`,
  );
  console.log(`Apps with recoverable data: ${t.appsWithData}`);
  console.log("\nTop 20 apps by data size:");
  for (const a of report.applications.slice(0, 20)) {
    console.log(
      `  ${a.bundleId.padEnd(42)} ${mb(a.totalBytes).padStart(10)}  files=${String(a.fileCount).padStart(5)}  dbs=${a.sqliteDbs.length}`,
    );
  }
  console.log("=======================================================================\n");
}

main().catch((err) => {
  log.error("Inventory failed", { error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
