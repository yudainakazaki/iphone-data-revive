/**
 * Extract (decrypt) every file belonging to one or more domains to
 * `output/decrypted/<domain>/<relativePath>`, preserving structure.
 *
 *   BACKUP_PASSWORD=… node --import tsx scripts/extract-app.ts <domainSubstring> [more…]
 *
 * Example: extract Airbnb's app + group containers:
 *   … scripts/extract-app.ts com.airbnb.app
 */
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { BackupManifest, createLogger } from "@idr/core";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BACKUP_ROOT = join(REPO_ROOT, "backup");
const log = createLogger("extract-app");

async function main(): Promise<void> {
  const password = process.env.BACKUP_PASSWORD ?? process.argv[2];
  const needles = process.argv.slice(3);
  if (!password || needles.length === 0) {
    log.error("Usage: BACKUP_PASSWORD=… node --import tsx scripts/extract-app.ts <domainSubstring> [more…]");
    process.exit(1);
  }

  const manifest = await BackupManifest.open(BACKUP_ROOT, password, { log: log.child("core") });
  const outRoot = join(REPO_ROOT, "output", "decrypted");

  let extracted = 0;
  let failed = 0;
  let bytes = 0;
  for (const row of manifest.files()) {
    if (row.type !== "file") continue;
    if (!needles.some((n) => row.domain.includes(n))) continue;
    const dest = join(outRoot, row.domain, row.relativePath);
    try {
      manifest.extractFileTo(row, dest);
      extracted++;
      bytes += row.size;
    } catch (err) {
      failed++;
      log.warn("Failed to extract", {
        path: row.reconstructedPath,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  log.info("Extraction complete", {
    extracted,
    failed,
    megabytes: +(bytes / 1048576).toFixed(1),
    outRoot,
  });
  manifest.close();
}

main().catch((err) => {
  log.error("Extraction failed", { error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
