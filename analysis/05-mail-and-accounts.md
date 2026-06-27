# Mail & Accounts recovery (second plugin)

> Status: **Complete.** Second app recovered end-to-end via the plugin system.
> Source of truth: `output/plugins/com.apple.accounts/{app,accounts,mailboxes}.json`.

## The question: is there Gmail / Mail data?

Investigated thoroughly. The headline findings:

| Looked for | Result |
|---|---|
| **Gmail app** (`com.google.Gmail`) | **Not installed.** Many Google apps are present (Maps, Photos, Translate, Calendar, Keep, Authenticator) but not Gmail. `udainakazaki@gmail.com` appears only as the **Apple ID username**, not a Gmail mailbox. |
| **Apple Mail messages** (`Envelope Index`, `.emlx`, bodies) | **Not in the backup.** iOS deliberately excludes the Mail message store; `HomeDomain/Library/Mail` survives only as an empty directory node (no descendant files). |
| **Configured accounts** (`HomeDomain/Library/Accounts/Accounts3.sqlite`) | **Found** — 14 meaningful accounts including a real IMAP/SMTP mail account. |
| **IMAP mailbox structure** (`.mboxCache.plist`) | **Found** — folder skeleton + server capabilities for the SoftBank IMAP account. |

So there are **no emails to display**. The recoverable, mail-related data is *account configuration* and the *mailbox folder skeleton* — which is what this plugin surfaces. We do not fabricate messages.

## Evidence

- `Accounts3.sqlite` → `ZACCOUNT` joined to `ZACCOUNTTYPE`. Mail accounts found:
  - `zayfjktgkt@i.softbank.jp` — `com.apple.account.IMAP` (incoming), active
  - `zayfjktgkt@smtp.softbank.jp` — `com.apple.account.SMTP` (outgoing), active
  - plus iCloud / Apple ID (`udainakazaki@gmail.com`), Game Center, CalDAV/CardDAV, iMessage/FaceTime, iTunes, holiday calendars, etc.
- `.mboxCache.plist` (binary plist) for the SoftBank IMAP account →
  - Folders: `INBOX`, `Drafts`, `Sent Messages`, `Deleted Messages`, `Notes`
  - Capabilities: `IMAP4REV1`, `NAMESPACE`, `XAPPLEPUSHSERVICE`, `UIDPLUS`, `QUOTA`, `ID`
  - The same cache is stored twice (once labelled with the email, once under an opaque UUID); the plugin de-duplicates by folder signature and keeps the labelled copy.
- `ZDATE` is a Core Data timestamp (seconds since 2001-01-01); converted to ISO for the "Added" date.

## What the plugin produces

`packages/plugins/accounts` (`@idr/plugin-accounts`), id `com.apple.accounts`, view `accounts`:

- `accounts.json` — every configured account: `type`, `typeId`, `username`, `description`, `active`, `owningBundleId`, `addedAt`, `isMail`.
- `mailboxes.json` — IMAP mailbox folder caches: `account`, `mailboxes[]`, `capabilities[]`, `separator`, `source`.
- `app.json` — summary (`accounts`, `mailAccounts`, `mailboxes`) + an explicit note that no message content exists.

## Viewer

`apps/viewer/src/views/AccountsView.vue`, routed by `view === "accounts"`:

- An honesty banner explaining no email messages are in the backup.
- **Mail accounts** cards (type, address, active state, added date) + the **mailbox folder** chips and server capabilities.
- An **All accounts** table covering every configured service, with mail accounts tagged.

This validated the plugin architecture a second time: a brand-new data domain (system accounts) was added as an independent plugin + one viewer component, with no changes to the core or the Airbnb plugin.
