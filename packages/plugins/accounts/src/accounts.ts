import { basename } from "node:path";
import { SqliteDb, asDict, readPlistBuffer, type ManifestFileRow } from "@idr/core";
import type { AppPlugin, PluginContext, PluginResult } from "@idr/plugin-api";

/**
 * Accounts & Mail recovery.
 *
 * iOS does NOT back up the Mail message store (`Library/Mail` is excluded for
 * data protection), and there is no Gmail app in this backup. What *is*
 * recoverable is the system account configuration — `Library/Accounts/
 * Accounts3.sqlite` — and the IMAP mailbox-folder cache (`.mboxCache.plist`).
 *
 * This plugin therefore reconstructs the *accounts* configured on the device
 * (which email/calendar/social services were set up) and the mailbox folder
 * skeleton for any IMAP mail account. It never fabricates messages, because no
 * message content exists in the backup.
 */

interface Account {
  description: string | null;
  username: string | null;
  /** Friendly type, e.g. "IMAP", "Google", "iCloud / Apple ID". */
  type: string;
  /** Raw account-type identifier, e.g. "com.apple.account.IMAP". */
  typeId: string | null;
  active: boolean;
  owningBundleId: string | null;
  /** When the account was added (ISO 8601), derived from Core Data timestamp. */
  addedAt: string | null;
  /** True for mail-protocol accounts (IMAP/POP/SMTP/Exchange/webmail). */
  isMail: boolean;
}

interface MailboxCache {
  /** Best-effort account label inferred from the cache file's path. */
  account: string | null;
  source: string;
  separator: string | null;
  mailboxes: string[];
  capabilities: string[];
}

const ACCOUNTS_DB = (r: ManifestFileRow): boolean =>
  r.domain === "HomeDomain" && r.relativePath === "Library/Accounts/Accounts3.sqlite";

const MBOX_CACHE = (r: ManifestFileRow): boolean =>
  r.type === "file" && /\.mboxCache\.plist$/.test(r.relativePath);

/** Mail-protocol account types (substring match on the type identifier). */
const MAIL_TYPE_HINTS = ["IMAP", "POP", "SMTP", "Exchange", "Yahoo", "Hotmail", "aol", "mso", "Mail"];

/** Core Data epoch (2001-01-01) → ISO. Values are seconds. */
function coreDataToIso(v: unknown): string | null {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date((n + 978_307_200) * 1000).toISOString();
}

function friendlyType(typeId: string | null): string {
  if (!typeId) return "Unknown";
  const id = typeId.replace(/^com\.apple\.account\./, "");
  const map: Record<string, string> = {
    AppleAccount: "iCloud / Apple ID",
    AppleID: "Apple ID",
    AppleIDAuthentication: "Apple ID (auth)",
    CloudKit: "iCloud (CloudKit)",
    Google: "Google",
    Exchange: "Exchange",
    IMAP: "IMAP (mail)",
    IMAPMail: "IMAP (mail)",
    POP: "POP (mail)",
    SMTP: "SMTP (outgoing mail)",
    CalDAV: "Calendar (CalDAV)",
    CardDAV: "Contacts (CardDAV)",
    GameCenter: "Game Center",
    FaceTime: "FaceTime",
    Madrid: "iMessage",
    IdentityServices: "iMessage / identity",
    HolidayCalendar: "Holiday calendar",
    SubscribedCalendar: "Subscribed calendar",
    iTunesStore: "iTunes / App Store",
  };
  return map[id] ?? id;
}

function isMailType(typeId: string | null): boolean {
  if (!typeId) return false;
  return MAIL_TYPE_HINTS.some((h) => typeId.toLowerCase().includes(h.toLowerCase()));
}

interface AccountRow extends Record<string, unknown> {
  ZACCOUNTDESCRIPTION: string | null;
  ZUSERNAME: string | null;
  ZACTIVE: number | null;
  ZOWNINGBUNDLEID: string | null;
  ZDATE: number | null;
  typeId: string | null;
}

function parseMailboxCache(row: ManifestFileRow, bytes: Buffer): MailboxCache | null {
  let dict: Record<string, unknown>;
  try {
    dict = asDict(readPlistBuffer(bytes));
  } catch {
    return null;
  }
  const rawMboxes = Array.isArray(dict["mboxes"]) ? (dict["mboxes"] as unknown[]) : [];
  const mailboxes = rawMboxes
    .map((m) => (m && typeof m === "object" ? (m as Record<string, unknown>)["MailboxName"] : null))
    .filter((n): n is string => typeof n === "string");
  if (mailboxes.length === 0) return null;
  const caps = Array.isArray(dict["capabilities"])
    ? (dict["capabilities"] as unknown[]).filter((c): c is string => typeof c === "string")
    : [];

  // Infer the account label from the path, e.g. ".../IMAP-zayfjktgkt@imap.softbank.jp/.mboxCache.plist".
  const accountMatch = /IMAP-([^/]+)/.exec(row.relativePath);
  return {
    account: accountMatch?.[1] ?? null,
    source: row.relativePath,
    separator: typeof dict["separator"] === "string" ? (dict["separator"] as string) : null,
    mailboxes,
    capabilities: caps,
  };
}

export const accountsPlugin: AppPlugin = {
  id: "com.apple.accounts",
  displayName: "Accounts & Mail",
  description:
    "Email, calendar and social accounts configured on the device (from Accounts3.sqlite) plus the IMAP mailbox folder structure. No email messages are stored in iOS backups.",
  domains: ["HomeDomain"],
  view: "accounts",

  detect(ctx) {
    return ctx.files().some(ACCOUNTS_DB);
  },

  async recover(ctx: PluginContext): Promise<PluginResult> {
    const warnings: string[] = [];
    const files = ctx.files();

    const accounts: Account[] = [];
    const dbRow = files.find(ACCOUNTS_DB);
    if (!dbRow) {
      warnings.push("Accounts3.sqlite not found.");
    } else {
      let db: SqliteDb | undefined;
      try {
        db = await SqliteDb.openBuffer(ctx.read(dbRow));
        const rows = db.all<AccountRow>(
          `SELECT a.ZACCOUNTDESCRIPTION, a.ZUSERNAME, a.ZACTIVE, a.ZOWNINGBUNDLEID, a.ZDATE,
                  t.ZIDENTIFIER AS typeId
           FROM ZACCOUNT a
           LEFT JOIN ZACCOUNTTYPE t ON a.ZACCOUNTTYPE = t.Z_PK
           WHERE a.ZUSERNAME IS NOT NULL OR a.ZACCOUNTDESCRIPTION IS NOT NULL`,
        );
        for (const r of rows) {
          accounts.push({
            description: r.ZACCOUNTDESCRIPTION ?? null,
            username: r.ZUSERNAME ?? null,
            type: friendlyType(r.typeId),
            typeId: r.typeId ?? null,
            active: r.ZACTIVE === 1,
            owningBundleId: r.ZOWNINGBUNDLEID ?? null,
            addedAt: coreDataToIso(r.ZDATE),
            isMail: isMailType(r.typeId),
          });
        }
      } catch (err) {
        warnings.push(`Could not read Accounts3.sqlite: ${err instanceof Error ? err.message : err}`);
      } finally {
        db?.close();
      }
    }

    // Stable ordering: mail accounts first, then by type, then username.
    accounts.sort(
      (a, b) =>
        Number(b.isMail) - Number(a.isMail) ||
        a.type.localeCompare(b.type) ||
        (a.username ?? "").localeCompare(b.username ?? ""),
    );

    const mailboxes: MailboxCache[] = [];
    for (const row of files.filter(MBOX_CACHE)) {
      try {
        const parsed = parseMailboxCache(row, ctx.read(row));
        if (parsed) mailboxes.push(parsed);
      } catch (err) {
        warnings.push(`Could not parse ${basename(row.relativePath)}: ${err instanceof Error ? err.message : err}`);
      }
    }
    // De-duplicate identical mailbox sets (the same IMAP cache is stored under two
    // paths — one labelled with the email, one under an opaque UUID). Keep the
    // labelled copy.
    const bySignature = new Map<string, MailboxCache>();
    for (const m of mailboxes) {
      const sig = `${m.mailboxes.join(",")}|${m.capabilities.join(",")}`;
      const existing = bySignature.get(sig);
      if (!existing || (!existing.account && m.account)) bySignature.set(sig, m);
    }
    const uniqueMailboxes = [...bySignature.values()];

    const mailAccounts = accounts.filter((a) => a.isMail);

    const app = {
      id: accountsPlugin.id,
      displayName: accountsPlugin.displayName,
      description: accountsPlugin.description,
      view: accountsPlugin.view,
      generatedAt: new Date().toISOString(),
      owner: null,
      summary: {
        accounts: accounts.length,
        mailAccounts: mailAccounts.length,
        mailboxes: uniqueMailboxes.reduce((n, m) => n + m.mailboxes.length, 0),
      },
      sources: [
        ...(dbRow ? [dbRow.relativePath] : []),
        ...uniqueMailboxes.map((m) => m.source),
      ],
      note:
        "iOS backups do not include Apple Mail message contents (the Mail store is excluded for data protection), and no Gmail app is installed. This shows account configuration and mailbox folder structure only.",
    };

    ctx.writeJson("app.json", app);
    ctx.writeJson("accounts.json", accounts);
    ctx.writeJson("mailboxes.json", uniqueMailboxes);

    return {
      id: accountsPlugin.id,
      displayName: accountsPlugin.displayName,
      description: accountsPlugin.description,
      view: accountsPlugin.view,
      ok: true,
      summary: app.summary,
      outputs: ["app.json", "accounts.json", "mailboxes.json"],
      warnings,
    };
  },
};
