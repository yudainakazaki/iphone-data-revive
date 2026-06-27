/**
 * Run application plugins against the decrypted backup and write their structured
 * JSON into output/plugins/<id>/, plus an output/plugins/index.json that the
 * viewer uses to populate its sidebar.
 *
 *   BACKUP_PASSWORD=… node --import tsx scripts/run-plugin.ts [pluginId…]
 *
 * With no pluginId, every registered plugin that `detect`s data is run.
 */
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { BackupManifest, createLogger } from "@idr/core";
import { createPluginContext, type AppPlugin, type PluginResult } from "@idr/plugin-api";
import { airbnbPlugin } from "@idr/plugin-airbnb";
import { accountsPlugin } from "@idr/plugin-accounts";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BACKUP_ROOT = join(REPO_ROOT, "backup");
const OUTPUT_PLUGINS = join(REPO_ROOT, "output", "plugins");
const log = createLogger("run-plugin");

const REGISTRY: AppPlugin[] = [airbnbPlugin, accountsPlugin];

async function main(): Promise<void> {
  const password = process.env.BACKUP_PASSWORD ?? process.argv[2];
  if (!password) {
    log.error("No password provided. Set BACKUP_PASSWORD or pass it as the first argument.");
    process.exit(1);
  }
  const requested = process.argv.slice(3);
  const plugins = requested.length
    ? REGISTRY.filter((p) => requested.includes(p.id))
    : REGISTRY;

  const manifest = await BackupManifest.open(BACKUP_ROOT, password, { log: log.child("core") });

  const results: PluginResult[] = [];
  for (const plugin of plugins) {
    const ctx = createPluginContext(plugin, manifest, OUTPUT_PLUGINS, log);
    const present = await plugin.detect(ctx);
    if (!present) {
      log.warn("Plugin found no data; skipping", { plugin: plugin.id });
      continue;
    }
    log.info("Running plugin", { plugin: plugin.id });
    const result = await plugin.recover(ctx);
    results.push(result);
    log.info("Plugin finished", { plugin: plugin.id, summary: result.summary, warnings: result.warnings.length });
  }

  // Sidebar manifest for the viewer.
  const index = {
    generatedAt: new Date().toISOString(),
    device: manifest.info.device,
    apps: results.map((r) => ({
      id: r.id,
      displayName: r.displayName,
      description: r.description,
      view: r.view,
      summary: r.summary,
      outputs: r.outputs,
      warnings: r.warnings,
    })),
  };
  mkdirSync(OUTPUT_PLUGINS, { recursive: true });
  writeFileSync(join(OUTPUT_PLUGINS, "index.json"), JSON.stringify(index, null, 2));
  log.info("Wrote viewer index", { path: join(OUTPUT_PLUGINS, "index.json"), apps: results.length });

  manifest.close();
}

main().catch((err) => {
  log.error("run-plugin failed", { error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
