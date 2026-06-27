# iPhone Data Revive

Reconstruct a recovered iPhone backup into a **browsable, searchable, extensible archive of a digital life** — not just a pile of extracted files.

This is a digital-archaeology project: it decrypts an encrypted iOS backup, rebuilds the original on-device filesystem from `Manifest.db`, and (via a plugin per app) turns raw SQLite/plist/media into faithful, structured, viewable data.

## Status

| Phase | Goal | State |
|---|---|---|
| 1 | Inspect backup, explain format, parse `Manifest.db`, reconstruct file tree, document | ✅ Done |
| 2 | Core library: decryption, filesystem reconstruction, reusable APIs | ✅ Done |
| 3 | Discover installed apps, produce inventory | ✅ `output/analysis/inventory.json` |
| 4 | Recover apps end-to-end (JSON + viewer), repeat per app | ✅ **Airbnb**, **Accounts & Mail** |
| — | Generic database browser + file restore | ✅ Backend API + Databases tab |

Reports: [`analysis/01-backup-inspection.md`](analysis/01-backup-inspection.md) · [`02-decrypted-inventory.md`](analysis/02-decrypted-inventory.md) · [`03-airbnb-recovery.md`](analysis/03-airbnb-recovery.md) · [`04-data-review-and-restore.md`](analysis/04-data-review-and-restore.md) · [`05-mail-and-accounts.md`](analysis/05-mail-and-accounts.md)

## What works today

### Core (`packages/core`)

- Decrypt encrypted iOS backups (keybag → `ManifestKey` → `Manifest.db` → per-file AES-CBC)
- Reconstruct original file paths from `Manifest.db` `Files` table
- Read binary/XML plists, decode `MBFile` NSKeyedArchiver blobs
- Open SQLite databases via `sql.js` (pure WASM — no native build)

### Registered plugins (`npm run run-plugin`)

| Plugin | ID | Viewer | Recovers |
|---|---|---|---|
| **Airbnb** | `com.airbnb.app` | `conversations` | Message threads, inbox preview, **20 trips/reservations** (dates, city, listing, nightly rate, host, photos, confirmation codes, host profile links) |
| **Accounts & Mail** | `com.apple.accounts` | `accounts` | 14 configured accounts (IMAP/SMTP, iCloud, calendars, etc.) + IMAP mailbox folder structure |

> **Honesty:** iOS backups do **not** include Apple Mail message bodies, and no Gmail app is installed in this backup. The Accounts plugin shows account configuration only — not emails.

### Viewer (`apps/viewer`)

Vue 3 + Vite + TypeScript + TailwindCSS desktop-style explorer:

- **Home** — device overview, recovered app cards, link to database explorer
- **Apps → Airbnb** — Messages tab + **Trips** tab (booking cards with listing/facility photos, host avatars, rates, host profile / listing links)
- **Apps → Accounts & Mail** — mail accounts, mailbox folders, full account table
- **Databases** — 3-pane SQLite explorer (database → tables → paginated rows)

### Backend (`apps/backend`)

Local read-only API that decrypts on demand:

- `GET /api/overview` — device info + file/database counts
- `GET /api/databases` — list all SQLite databases in the backup
- `GET /api/databases/:fileID/schema` — table list + row counts
- `GET /api/databases/:fileID/tables/:table` — paginated rows (BLOB-safe JSON)
- `GET /api/file/:fileID` — decrypted file bytes

### Scripts

| Command | Purpose |
|---|---|
| `npm run inventory` | Decrypt `Manifest.db`, walk `Files`, write `output/analysis/inventory.json` |
| `npm run run-plugin [id…]` | Run app plugins → `output/plugins/<id>/*.json` + sidebar index |
| `npm run backend` | Start local API (default `:5181`) |
| `npm run restore [filter…]` | Decrypt files → `output/restored/` preserving original layout |
| `npm run extract-app` | Extract all files for given domain(s) → `output/decrypted/` |

## The backup is encrypted

This backup has `IsEncrypted = 1`. Nothing can be read without the **backup password**. The password is read from `BACKUP_PASSWORD` (or argv) and **never written to disk**.

Place your iPhone backup in `backup/` (see `.gitignore` — backup data is never committed).

## Layout

```
backup/                 READ-ONLY source — place your iTunes/Finder backup here (git-ignored)
output/                 all decrypted / recovered data (git-ignored)
  decrypted/            reconstructed artifacts (e.g. decrypted Manifest.db)
  analysis/             inventory.json
  plugins/<id>/         structured JSON per recovered app
  restored/             optionally restored file tree
analysis/               human-authored Markdown reports
scripts/                CLIs (inventory, run-plugin, restore, extract-app)
packages/
  core/                 app-agnostic: crypto, manifest, plist, sqlite
  plugin-api/           AppPlugin contract + PluginContext
  plugins/
    airbnb/             Airbnb messaging + booking history
    accounts/           system accounts + IMAP mailbox folders
apps/
  backend/              local read-only API over decrypted backup
  viewer/               Vue 3 explorer UI
```

## Quick start

```bash
npm install
npm run typecheck

# 1. Inventory — decrypt Manifest.db, list all apps/databases/files
BACKUP_PASSWORD='<your password>' npm run inventory

# 2. Recover apps → structured JSON
BACKUP_PASSWORD='<your password>' npm run run-plugin

# 3a. Viewer only (static plugin JSON from output/)
npm --workspace @idr/viewer run dev      # → http://localhost:5180

# 3b. Viewer + backend (live database browsing)
BACKUP_PASSWORD='<your password>' npm run backend          # terminal 1 → :5181
npm --workspace @idr/viewer run dev                         # terminal 2 → :5180
```

If an old dev server is still running, restart it (or use a fresh port) so Vite picks up the latest viewer code:

```bash
IDR_BACKEND=http://localhost:5181 npx vite --port 5193 --strictPort   # from apps/viewer/
```

### Restore decrypted files to disk

```bash
BACKUP_PASSWORD='<your password>' npm run restore
BACKUP_PASSWORD='<your password>' npm run restore com.airbnb.app CameraRollDomain   # filtered
```

## Adding a new app plugin

1. Create `packages/plugins/<name>/` implementing `AppPlugin` from `@idr/plugin-api`
2. Register it in `scripts/run-plugin.ts` `REGISTRY`
3. Add a tsconfig reference in root `tsconfig.json`
4. Add a viewer component keyed by your plugin's `view` string in `apps/viewer/src/App.vue`

See `packages/plugins/airbnb/` and `packages/plugins/accounts/` as references.

## Design principles

- **Evidence-driven.** Never invent data. If something can't be recovered, report why.
- **`core` knows nothing about specific apps.** All app knowledge lives in independent plugins.
- **`backup/` is immutable.** Everything writable goes to `output/`.
- **Secrets never touch disk.** The password lives only in memory at runtime.
- **Strong typing, modular, testable, heavily logged.**

## Security / privacy

This tool processes deeply personal data and a backup password. `backup/`, `output/`, and all `.env`/secret files are git-ignored. **Do not commit recovered data, backup blobs, or the password.**
