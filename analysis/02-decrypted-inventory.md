# Phase 1 (cont.) + Phase 3 — Decrypted Manifest & Application Inventory

> Status: **Manifest.db decrypted, file tree reconstructed, inventory generated.**
> All numbers below were produced by `scripts/inventory.ts` against the real decrypted `Manifest.db`. Machine-readable source of truth: [`output/analysis/inventory.json`](../output/analysis/inventory.json).

---

## 1. Decryption — what happened, step by step

The password (supplied by the operator) was fed through the exact iOS backup decryption pipeline implemented in `packages/core`:

1. **Parse `BackupKeyBag`** (TLV) → keybag type `1`, version `5`, **11 protection-class keys**, double-protection present.
2. **Derive passphrase key** (iOS 10.2+ double PBKDF2):
   - `PBKDF2-HMAC-SHA256(password, DPSL, 10,000,000)` → intermediate
   - `PBKDF2-HMAC-SHA1(intermediate, SALT, 10,000)` → passphrase key
   - (The 10M-iteration first round is why unlock takes ~11 s — this is Apple's anti-brute-force cost, working as intended.)
3. **Unwrap 11 class keys** via RFC 3394 AES Key Unwrap — all succeeded → password is correct.
4. **Unwrap `ManifestKey`** (protection class `3`) → AES-256 key.
5. **Decrypt `Manifest.db`** with AES-256-CBC (zero IV) → verified the result begins with `SQLite format 3\0`.
6. Decrypted DB written (read-only artifact) to `output/decrypted/Manifest.db` (31,592,464 bytes). The backup itself was never modified.

> If any step had failed (wrong password), the integrity check in RFC 3394 unwrap or the SQLite-magic check would have raised explicitly — no silent/incorrect output.

---

## 2. Reconstructed filesystem — totals

| Metric | Value |
|---|---|
| `Files` table rows | **28,297** |
| Regular files | 17,350 |
| Directories | 10,890 |
| Symlinks / other | remainder |
| Total logical bytes | **≈ 1,599.9 MB** |
| SQLite databases | **287** |
| `.plist` files | 1,463 |
| Images | 3,635 |
| Videos | 258 |
| Audio | 100 |

Path reconstruction: each row's original location is `domain` + `relativePath` (e.g. `AppDomain-com.airbnb.app/Documents/guest_inbox_157811630.db`), and its encrypted bytes live at `backup/<fileID[0:2]>/<fileID>`.

---

## 3. System data domains (highest value, app-independent)

| Domain | Files | Size | Contains |
|---|---|---|---|
| `CameraRollDomain` | 1,773 | 312.6 MB | **Photos & videos** + `Photos.sqlite` |
| `HomeDomain` | 1,668 | 220.0 MB | Safari history/bookmarks, Mail, Notes, Contacts, Calendar, app prefs |
| `MediaDomain` | 108 | 33.7 MB | Voicemail, iTunes media |
| `HealthDomain` | 14 | 31.8 MB | `healthdb.sqlite` (HealthKit) |
| `HomeKitDomain` | 4 | 10.1 MB | HomeKit |
| `KeychainDomain` | 2 | 3.4 MB | Keychain backup |

> Apple system apps (Mail, Safari, Notes, Contacts, Calendar, Photos) do **not** have `AppDomain-*` entries — their data lives in these system domains. The plugin layer must map a logical app → one or more domains + relative-path globs.

---

## 4. Target applications — recoverability assessment

Bundle-id-scoped domains were aggregated (app domain + its `AppDomainGroup-*` / `AppDomainPlugin-*` siblings are listed separately in the JSON).

| App | Where the data is | Headline databases | Verdict |
|---|---|---|---|
| **Airbnb** `com.airbnb.app` | `AppDomain-com.airbnb.app` (178 files, 24.5 MB, 16 DBs) | `guest_inbox_157811630.db` (3.3 MB), `host_inbox_*.db`, `messaging_core.sqlite3`, `user_*_guest_messaging_core.sqlite3` | ⭐ **Excellent** — self-contained messaging + booking SQLite. Ideal first plugin. |
| **LINE** `jp.naver.line` (+ `group.com.linecorp.line`) | app 139 MB / group 214 MB | `Contacts.sqlite`, `line.album.sqlite3`, `NotificationModel.sqlite`, `AvatarProfile.sqlite` | Rich but large/complex; chat content often in protected stores. |
| **Instagram** `com.burbn.instagram` | app 3.7 MB | `DirectSQLiteDatabase/4906724696.db` (2.1 MB — DMs), `time_in_app_*.db` | Good — direct messages recoverable. |
| **Notes** (Apple) | `group.com.apple.notes` (17 MB) + `com.apple.mobilenotes` (204 files) | `NoteStore.sqlite` | Good — standard schema, well documented. |
| **Photos** (Apple) | `CameraRollDomain` (312 MB) | `Photos.sqlite` | Excellent — media + metadata. Large media recovery. |
| **Safari** (Apple) | `HomeDomain/Library/Safari` + `com.apple.mobilesafari` | `History.db`, `Bookmarks.db`, `AutoFillCorrections.db` (12 MB) | Good. |
| **WhatsApp** `net.whatsapp.WhatsApp` | data is in **`group.net.whatsapp.WhatsApp.shared`** (338 MB, 8 DBs) | `ChatStorage.sqlite` | Excellent, but lives in the group container, not the app domain. |
| **Messenger** `com.facebook.Messenger` | app domain nearly empty (0.5 MB) | only WebKit `observations.db` | ⚠️ Sparse — main store likely in a group/shared container; needs deeper search. |
| **Gmail** | — | — | Not installed. |
| **Apple Mail** | `HomeDomain/Library/Mail` | `Envelope Index` (SQLite) | Present via HomeDomain; medium complexity. |

**Key architectural insight discovered:** an app's data is frequently split across its `AppDomain-*` **and** one or more `AppDomainGroup-*` shared containers (WhatsApp, LINE, Instagram, Notes all do this). The plugin API must let a plugin claim **multiple domains**, not just `AppDomain-<bundleId>`.

---

## 5. Recommended Phase 4 target: **Airbnb**

Reasons:
- It is the project's first-listed target.
- Its data is **fully self-contained** in one `AppDomain`, so it exercises the core end-to-end without the multi-container complications of LINE/WhatsApp.
- It has clear, joinable SQLite (`guest_inbox`, `host_inbox`, `messaging_core`) — a great showcase for "reconstruct a conversation timeline" and a clean JSON export + viewer panel.
- It validates the plugin contract before we tackle the harder group-container apps.

---

## 6. How to reproduce

```bash
npm install
BACKUP_PASSWORD='<password>' node --import tsx scripts/inventory.ts
# → output/analysis/inventory.json  and  output/decrypted/Manifest.db
```

The password is read only from the `BACKUP_PASSWORD` env var (or argv); it is never written to disk or committed.
