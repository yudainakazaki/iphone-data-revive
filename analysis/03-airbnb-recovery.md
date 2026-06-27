# Phase 4 — Airbnb Recovery (first end-to-end plugin)

> Status: **Complete.** First app recovered end-to-end: decrypt → parse → structured JSON → viewer.
> Source of truth: `output/plugins/com.airbnb.app/{app,conversations,inbox,reservations}.json`.

## Where Airbnb keeps its data (evidence)

All under `AppDomain-com.airbnb.app/Library/Application Support/`:

| File | Role | Notable tables |
|---|---|---|
| `user_<ownerId>_guest_messaging_core.sqlite3` | Canonical messaging store (per user) | `users`, `threads`, `messages`, `thread_users` |
| `messaging_core.sqlite3` | Older/secondary messaging store | same schema (message bodies empty here) |
| `guest_inbox_<ownerId>.db` | Guest inbox snapshot (21 threads) | `threads(label,last_message,last_message_at)`, `posts` |
| `host_inbox_<ownerId>.db`, `host_experience_inbox_<ownerId>.db` | Host-side inboxes | `threads` |

Key facts established by inspection (not assumption):

- `messages.content` is JSON. For `type='text'` it is `{"body": "..."}`. Types `event_description`, `bulletin`, `multipart` carry a `body`/`sub_messages` and are system/event lines.
- `messages.created_at` is **epoch milliseconds**.
- Thread `content` JSON contains `homeBookingData` with a listing link `/rooms/<id>?check_in=YYYY-MM-DD&check_out=YYYY-MM-DD` and a `sidebarType` (`GUEST_PREBOOKING`/`GUEST_POSTBOOKING`). Forward slashes are escaped (`\/`), so the parser unescapes before matching.
- Owner user id is derived from the DB filenames (`user_<id>_…`, `…_for_user_id_<id>`) → `157811630` ("Yudai").
- The `thread_json_string` column in `guest_inbox` is a **Swift `AnyHashable` debug dump, not JSON**. We parse it with conservative, targeted regexes (`reservations.ts`) to recover the booking history. It uses CoreFoundation escapes (`\UXXXX` for non-ASCII), which we decode. A given key may be declared `<null>` in one branch and carry the real value in another, so extraction takes the first **non-null** match.

## Booking history (per stay)

Each inbox thread that carries a booking signal becomes one `Reservation` in `reservations.json`. Fields recovered for all 20 stays:

| Field | Source key (in the Swift dump) | Example |
|---|---|---|
| `confirmationCode` | `confirmation_code` | `HMAB83FAXS` |
| `status` / `statusCode` | `status_string` / `status_code` | `Completed` / `1` |
| `checkIn` / `checkOut` / `nights` | `check_in` / `check_out` (nights computed) | `2019-09-11 → 2019-09-13` · 2 nights |
| `city` / `publicAddress` | `localized_city` / `public_address` | `Wanhua District` / `…, Taipei City, Taiwan` |
| `locationExact` | `is_location_exact` | `false` (exact address is **not** cached pre-booking) |
| `listingId` / `listingUrl` | `listing_i_d` (→ `airbnb.com/rooms/<id>`) | `30915899` |
| `listingName` | first `name` in payload | `…ｼﾝｸﾞﾙﾙｰﾑ…` |
| `roomType` | `room_type_category` | `Hotel room` |
| `nightlyRate` / `nightlyRateAmount` | `rate.amount_formatted` / `rate.amount` | `$34` / `34` |
| `totalPrice` / `currency` | `price_native` / `native_currency` | only cached on pre-booking threads (null for confirmed stays here) |
| `personCapacity` / `guests` | `person_capacity` / `number_of_guests` | `2` |
| `canceledByHost` | `is_canceled_by_host` | `false` |
| `createdAt` | `created_at` (when the thread/inquiry began) | `2019-03-22T05:01:40Z` |
| `listingThumbnailUrl` | `thumbnail_url` / `picture_url` (an `im/pictures/<uuid>` photo, not an avatar) | listing photo |
| `hostName` / `hostThumbnailUrl` | first non-owner `first_name` / avatar (`im/users/…` or `im/pictures/user/…`) | `Nicole` |

> Image URLs need care: Airbnb uses **two** avatar formats (`im/users/<id>/…` and `im/pictures/user/<uuid>`), while listing photos are `im/pictures/<uuid>` with no `user/` segment. The parser classifies on that distinction so listing photos and host avatars don't get swapped.

**Detailed (street-level) address is not recoverable.** Across every stay `full_address`, `street_native`, and lat/lng are `<null>` and `is_location_exact = 0` — Airbnb only caches the approximate city/region (`public_address`) before a booking is confirmed.

## What was recovered

| Metric | Value |
|---|---|
| Conversations with full message history | 3 |
| Total messages | 22 |
| Inbox threads (preview list) | 21 |
| Reservations / stays recovered | 20 |
| Participants | 4 |

Two threads reconstruct completely with real bilingual (EN/JP) host↔guest messages, booking listing `#40930733`, and stay dates `2020-07-08 → 2020-07-14`.

## Honesty / limitations (evidence-driven)

- Thread `747152136` exists in `messaging_core.sqlite3` but its message **bodies are empty in the backup** — we surface the messages with `text: null` and the viewer shows "No message bodies were cached", rather than inventing content.
- 18 of the 21 inbox threads have only a **preview** (`last_message`) cached, not full history — these are shown with a `preview only` badge.
- Avatars are remote `muscache.com` URLs (no local media to recover); the viewer loads them best-effort.

## How to reproduce

```bash
BACKUP_PASSWORD='<password>' npm run run-plugin            # all plugins
BACKUP_PASSWORD='<password>' npm run run-plugin com.airbnb.app
npm --workspace @idr/viewer run dev                         # open http://localhost:5180
```

## Plugin architecture validated

- `packages/plugin-api` — the `AppPlugin` contract (`detect` / `recover`) + injected `PluginContext` (decrypted file access, JSON/media writers). A plugin may claim **multiple domains** (needed for group-container apps).
- `packages/plugins/airbnb` — fully independent; depends only on `@idr/core` + `@idr/plugin-api`.
- Adding a new app = new folder under `packages/plugins/`, register it in `scripts/run-plugin.ts`, and (if a new layout) add a viewer component keyed by `view`.
