# Data Review & Restore — generic database browser + file restore

> Status: **Complete.** Every decrypted SQLite database is browsable in the viewer; any file can be restored on demand.

## What this adds

The Airbnb plugin gives a *curated* view of one app. This layer gives a *generic, evidence-driven* view of **everything**: all 268 SQLite databases across every domain, browsable table-by-table, row-by-row — plus on-demand restore of any decrypted file.

## Architecture

```
apps/backend (local, read-only)
  └─ opens the encrypted backup once (password from BACKUP_PASSWORD)
  └─ BackupRepository: indexes 17,350 files + 268 DB candidates
  └─ decrypts a DB the first time it is opened, caches the handle
  └─ HTTP API (no framework, Node http):
       GET /api/overview
       GET /api/databases[?q=]                       → list (domain/app/path/size)
       GET /api/databases/:fileID/schema             → tables + row counts + columns
       GET /api/databases/:fileID/tables/:t?limit&offset → paged rows (BLOB-safe)
       GET /api/file/:fileID                          → decrypted bytes (restore/preview)

apps/viewer
  └─ "Databases" tab → 3-pane explorer: databases ▸ tables ▸ paginated rows
  └─ dev server proxies /api → backend (IDR_BACKEND, default http://localhost:5181)
```

## Design decisions

- **Decrypt on demand, don't export.** Pre-exporting 268 DBs × all tables would be huge and stale. The backend decrypts a DB the first time it's requested and caches it. Private data never leaves memory except for what you view.
- **Generic SQLite detection** (`packages/core/src/sqlite/detect.ts`): name filter to pick candidates, authoritative `SQLite format 3` magic-byte check on open. WAL/SHM/journal side-cars are excluded.
- **BLOB-safe serialization.** Binary columns are returned as `{ $blob: <bytes>, preview: 0x… }` instead of dumping raw bytes into JSON.
- **Honest failures.** Tables backed by modules absent from the bundled sql.js WASM (e.g. `RTREE` spatial indexes in `Photos.sqlite`, FTS indexes) are flagged `n/a` with the engine's exact error — the other 69/70 Photos tables remain fully browsable. Nothing is faked.
- **Injection-safe.** Table names are validated against the live schema and quoted; `limit` is capped (≤500).

## Verified against real data

| Database | App / domain | Highlights |
|---|---|---|
| `NoteStore.sqlite` | group.com.apple.notes | `ZICCLOUDSYNCINGOBJECT` (148), `ACHANGE` (70,373) |
| `Photos.sqlite` | CameraRollDomain | 69/70 tables readable; `ACHANGE` 152,470; scene classifications 36,428 |
| `Line.sqlite` | group.com.linecorp.line | 39 MB store |
| `user_<id>_guest_messaging_core.sqlite3` | com.airbnb.app | messages/threads/users |

## Restore to disk

`scripts/restore.ts` (`npm run restore [filters…]`) decrypts files into
`output/restored/<domain>/<relativePath>` and writes a `manifest.json` index.
With no filter it restores everything; pass domain/path substrings to scope it.
The `backup/` folder is never modified.
