/**
 * Restore (decrypt) files from the backup into `output/restored/`, preserving
 * the original `<domain>/<relativePath>` layout, and write a `manifest.json`
 * index of everything restored.
 *
 *   BACKUP_PASSWORD=… node --import tsx scripts/restore.ts            # restore ALL files
 *   BACKUP_PASSWORD=… node --import tsx scripts/restore.ts com.airbnb HomeDomain
 *
 * Extra args are domain substrings; with none, every regular file is restored.
 * The backup is never modified; output is written only under output/restored/.
 */
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { BackupManifest, createLogger } from "@idr/core";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BACKUP_ROOT = join(REPO_ROOT, "backup");
const OUT_ROOT = join(REPO_ROOT, "output", "restored");
const log = createLogger("restore");

async function main(): Promise<void> {
  const password = process.env.BACKUP_PASSWORD ?? process.argv[2];
  if (!password) {
    log.error("No password. Set BACKUP_PASSWORD or pass it as the first argument.");
    process.exit(1);
  }
  // First positional arg is treated as password only if env var is unset.
  const filterStart = process.env.BACKUP_PASSWORD ? 2 : 3;
  const needles = process.argv.slice(filterStart);

  const manifest = await BackupManifest.open(BACKUP_ROOT, password, { log: log.child("core") });

  let restored = 0;
  let failed = 0;
  let bytes = 0;
  const index: { domain: string; path: string; bytes: number; type: string }[] = [];

  for (const row of manifest.files()) {
    if (row.type !== "file") continue;
    if (needles.length && !needles.some((n) => row.domain.includes(n) || row.relativePath.includes(n))) continue;
    const dest = join(OUT_ROOT, row.domain, row.relativePath);
    try {
      manifest.extractFileTo(row, dest);
      restored++;
      bytes += row.size;
      index.push({ domain: row.domain, path: row.relativePath, bytes: row.size, type: row.type });
      if (restored % 500 === 0) log.info("Progress", { restored, megabytes: +(bytes / 1048576).toFixed(1) });
    } catch (err) {
      failed++;
      log.warn("Failed to restore", {
        path: row.reconstructedPath,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  mkdirSync(OUT_ROOT, { recursive: true });
  writeFileSync(
    join(OUT_ROOT, "manifest.json"),
    JSON.stringify({ generatedAt: new Date().toISOString(), restored, failed, bytes, files: index }, null, 2),
  );

  log.info("Restore complete", {
    restored,
    failed,
    megabytes: +(bytes / 1048576).toFixed(1),
    outRoot: OUT_ROOT,
  });
  manifest.close();
}

main().catch((err) => {
  log.error("Restore failed", { error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
