/**
 * iPhone Data Revive — local backend API.
 *
 * Opens the encrypted backup once (password from BACKUP_PASSWORD) and exposes a
 * read-only HTTP API the viewer uses to browse every recovered SQLite database
 * and to restore (decrypt on demand) individual files such as photos.
 *
 *   BACKUP_PASSWORD=… node --import tsx apps/backend/src/server.ts
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createLogger } from "@idr/core";
import { BackupRepository, HttpError } from "./repository.js";

const REPO_ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..");
const BACKUP_ROOT = join(REPO_ROOT, "backup");
const PLUGINS_DIR = join(REPO_ROOT, "output", "plugins");
const PORT = Number(process.env.PORT ?? 5181);
const log = createLogger("backend");

function send(res: ServerResponse, status: number, body: unknown, contentType = "application/json"): void {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
  });
  if (body instanceof Buffer) res.end(body);
  else res.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function main(): Promise<void> {
  const password = process.env.BACKUP_PASSWORD ?? process.argv[2];
  if (!password) {
    log.error("No password. Set BACKUP_PASSWORD or pass it as the first argument.");
    process.exit(1);
  }

  const repo = await BackupRepository.open(BACKUP_ROOT, password);

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === "OPTIONS") return send(res, 204, "");
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    // parts: ["api", ...]
    try {
      if (parts[0] !== "api") return send(res, 404, { error: "Not found" });

      // /api/overview
      if (parts[1] === "overview" && parts.length === 2) {
        return send(res, 200, repo.overview());
      }

      // /api/databases  and  /api/databases/:fileID/schema  and /.../tables/:table
      if (parts[1] === "databases") {
        if (parts.length === 2) {
          return send(res, 200, repo.listDatabases(url.searchParams.get("q") ?? undefined));
        }
        const fileID = parts[2]!;
        if (parts[3] === "schema" && parts.length === 4) {
          return send(res, 200, await repo.schema(fileID));
        }
        if (parts[3] === "tables" && parts[4]) {
          const limit = Number(url.searchParams.get("limit") ?? 100);
          const offset = Number(url.searchParams.get("offset") ?? 0);
          return send(res, 200, await repo.table(fileID, parts[4], limit, offset));
        }
      }

      // /api/file/:fileID  (decrypted bytes for restore/preview)
      if (parts[1] === "file" && parts[2] && parts.length === 3) {
        const f = repo.file(parts[2]);
        return send(res, 200, f.bytes, f.contentType);
      }

      // /api/plugins/...  (passthrough to recovered plugin JSON)
      if (parts[1] === "plugins") {
        const rel = parts.slice(2).join("/") || "index.json";
        if (rel.includes("..")) return send(res, 403, { error: "Forbidden" });
        try {
          const data = await readFile(join(PLUGINS_DIR, rel));
          return send(res, 200, data, "application/json");
        } catch {
          return send(res, 404, { error: `No plugin artifact: ${rel}` });
        }
      }

      return send(res, 404, { error: "Unknown route", path: url.pathname });
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      log.error("Request failed", { path: url.pathname, error: err instanceof Error ? err.message : String(err) });
      return send(res, 500, { error: err instanceof Error ? err.message : "Internal error" });
    }
  });

  server.listen(PORT, () => log.info(`Backend listening on http://localhost:${PORT}`));
}

main().catch((err) => {
  log.error("Backend failed to start", { error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
