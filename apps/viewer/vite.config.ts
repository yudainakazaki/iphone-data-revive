import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";
import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OUTPUT_DIR = join(REPO_ROOT, "output");

const MIME: Record<string, string> = {
  ".json": "application/json",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

/**
 * Serve the repo's `output/` directory at `/data/*` so the viewer can fetch the
 * plugin JSON (and recovered media) without copying it or running a backend.
 * Read-only and path-traversal guarded.
 */
function serveOutput(): Plugin {
  return {
    name: "idr-serve-output",
    configureServer(server) {
      server.middlewares.use("/data", (req, res, next) => {
        const rel = normalize(decodeURIComponent((req.url ?? "/").split("?")[0]!));
        const abs = join(OUTPUT_DIR, rel);
        if (!abs.startsWith(OUTPUT_DIR)) {
          res.statusCode = 403;
          return res.end("Forbidden");
        }
        try {
          if (!statSync(abs).isFile()) return next();
        } catch {
          return next();
        }
        res.setHeader("Content-Type", MIME[extname(abs).toLowerCase()] ?? "application/octet-stream");
        createReadStream(abs).pipe(res);
      });
    },
  };
}

const BACKEND = process.env.IDR_BACKEND ?? "http://localhost:5181";

export default defineConfig({
  plugins: [vue(), tailwindcss(), serveOutput()],
  server: {
    port: 5180,
    proxy: {
      "/api": { target: BACKEND, changeOrigin: true },
    },
  },
});
