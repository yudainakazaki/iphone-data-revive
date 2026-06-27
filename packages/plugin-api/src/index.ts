import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BackupManifest, Logger, ManifestFileRow } from "@idr/core";

/**
 * The contract every application plugin implements. Plugins are completely
 * independent of one another and of the core; they receive a decrypted,
 * queryable backup and emit structured JSON (plus optional recovered media).
 */
export interface AppPlugin {
  /** Bundle identifier, e.g. "com.airbnb.app". Used as the output folder name. */
  readonly id: string;
  /** Human-friendly name shown in the viewer sidebar. */
  readonly displayName: string;
  /** Short description of what this plugin recovers. */
  readonly description: string;
  /**
   * Domain matchers this plugin claims. An app's data may be spread across its
   * AppDomain and one or more AppDomainGroup shared containers, so this is a list
   * of substrings matched against the manifest `domain` column.
   */
  readonly domains: string[];
  /** The viewer component used to render this plugin's data, e.g. "conversations". */
  readonly view: string;

  /** Cheap check: does this app appear to have any data in the backup? */
  detect(ctx: PluginContext): boolean | Promise<boolean>;

  /** Full recovery: parse, structure, write JSON/media, return a summary. */
  recover(ctx: PluginContext): Promise<PluginResult>;
}

/** Everything a plugin needs, injected by the runner. */
export interface PluginContext {
  readonly manifest: BackupManifest;
  /** Absolute output dir for this plugin, e.g. output/plugins/com.airbnb.app. */
  readonly outputDir: string;
  readonly logger: Logger;

  /** All manifest rows belonging to this plugin's claimed domains. */
  files(): ManifestFileRow[];
  /** Decrypt a file's bytes into memory. */
  read(row: ManifestFileRow): Buffer;
  /** Write a JSON artifact into the plugin's output dir; returns the path. */
  writeJson(name: string, data: unknown): string;
  /** Write a binary media file into the plugin's output dir under media/. */
  writeMedia(relPath: string, bytes: Buffer): string;
}

export interface PluginResult {
  id: string;
  displayName: string;
  description: string;
  view: string;
  ok: boolean;
  /** Headline metrics shown in the sidebar / report. */
  summary: Record<string, string | number>;
  /** Output files written, relative to the plugin output dir. */
  outputs: string[];
  /** Non-fatal issues (e.g. a db that couldn't be parsed). Evidence-driven honesty. */
  warnings: string[];
}

/** Build a {@link PluginContext} for a plugin over a decrypted backup. */
export function createPluginContext(
  plugin: AppPlugin,
  manifest: BackupManifest,
  outputRoot: string,
  logger: Logger,
): PluginContext {
  const outputDir = join(outputRoot, plugin.id);
  const outputs: string[] = [];

  const ctx: PluginContext = {
    manifest,
    outputDir,
    logger: logger.child(plugin.id),
    files() {
      return manifest.findFiles((r) => plugin.domains.some((d) => r.domain.includes(d)));
    },
    read(row) {
      return manifest.extractFile(row);
    },
    writeJson(name, data) {
      mkdirSync(outputDir, { recursive: true });
      const p = join(outputDir, name);
      writeFileSync(p, JSON.stringify(data, null, 2));
      outputs.push(name);
      return p;
    },
    writeMedia(relPath, bytes) {
      const p = join(outputDir, "media", relPath);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, bytes);
      outputs.push(join("media", relPath));
      return p;
    },
  };
  return ctx;
}
