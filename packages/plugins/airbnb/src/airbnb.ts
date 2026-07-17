import { basename } from "node:path";
import { SqliteDb, type ManifestFileRow } from "@idr/core";
import type { AppPlugin, PluginContext, PluginResult } from "@idr/plugin-api";
import { extractText, messageKind, safeParseJson } from "./content.js";
import {
  isReviewReminder,
  parseInboxPost,
  reminderFromPost,
  type InboxPost,
  type ReviewsExport,
} from "./posts.js";
import { parseReservation, hostProfileUrlFor, nightsBetween, messagingThreadIdFromBlob, type Reservation } from "./reservations.js";

interface UserInfo {
  id: string;
  name: string | null;
  avatarUrl: string | null;
}

interface Message {
  id: string;
  threadId: string;
  senderId: string;
  senderName: string | null;
  isOwner: boolean;
  type: string;
  kind: "message" | "system";
  text: string | null;
  timestamp: string | null;
  source: string;
}

interface Booking {
  listingId: string | null;
  listingUrl: string | null;
  checkIn: string | null;
  checkOut: string | null;
  sidebarType: string | null;
}

interface Conversation {
  id: string;
  /** Inbox thread id when linked (`guest_inbox` / `host_inbox` row id). */
  inboxThreadId: string | null;
  counterpart: UserInfo | null;
  participants: UserInfo[];
  booking: Booking;
  messageCount: number;
  firstMessageAt: string | null;
  lastMessageAt: string | null;
  messages: Message[];
  sources: string[];
}

interface InboxEntry {
  threadId: string;
  messagingThreadId: string | null;
  label: string | null;
  lastMessage: string | null;
  lastMessageAt: string | null;
  unread: boolean;
  role: "guest" | "host" | "unknown";
  hasFullHistory: boolean;
  source: string;
}

const epochToIso = (ms: unknown): string | null => {
  const n = typeof ms === "number" ? ms : Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  // values are epoch milliseconds
  return new Date(n).toISOString();
};

const isMessagingDb = (r: ManifestFileRow): boolean =>
  /messaging_core\.sqlite3$/.test(r.relativePath);

const isInboxDb = (r: ManifestFileRow): boolean =>
  /(guest|host)[^/]*inbox_\d+\.db$/.test(basename(r.relativePath));

/** Extract booking info from a thread's `content` JSON (best-effort, regex-based). */
function parseBooking(rawContent: string): Booking {
  // Airbnb stores JSON with escaped forward slashes (\/rooms\/…); unescape first.
  const content = rawContent.replace(/\\\//g, "/");
  const room = /\/rooms\/(\d+)/.exec(content);
  const checkIn = /check_in=(\d{4}-\d{2}-\d{2})/.exec(content);
  const checkOut = /check_out=(\d{4}-\d{2}-\d{2})/.exec(content);
  const sidebar = /"sidebarType"\s*:\s*"([^"]+)"/.exec(content);
  const listingId = room?.[1] ?? null;
  return {
    listingId,
    listingUrl: listingId ? `https://www.airbnb.com/rooms/${listingId}` : null,
    checkIn: checkIn?.[1] ?? null,
    checkOut: checkOut?.[1] ?? null,
    sidebarType: sidebar?.[1] ?? null,
  };
}

function detectOwnerId(files: ManifestFileRow[]): string | null {
  const counts = new Map<string, number>();
  for (const f of files) {
    for (const m of f.relativePath.matchAll(/(?:user_|inbox_|for_user_id_)(\d{4,})/g)) {
      const id = m[1]!;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [id, n] of counts) if (n > bestN) ((best = id), (bestN = n));
  return best;
}

export const airbnbPlugin: AppPlugin = {
  id: "com.airbnb.app",
  displayName: "Airbnb",
  description: "Guest/host message threads, participants, and booking context from Airbnb's local SQLite stores.",
  domains: ["AppDomain-com.airbnb.app"],
  view: "conversations",

  detect(ctx) {
    return ctx.files().some(isMessagingDb);
  },

  async recover(ctx: PluginContext): Promise<PluginResult> {
    const warnings: string[] = [];
    const files = ctx.files();
    const ownerId = detectOwnerId(files);
    ctx.logger.info("Recovering Airbnb data", {
      files: files.length,
      ownerId,
      messagingDbs: files.filter(isMessagingDb).length,
      inboxDbs: files.filter(isInboxDb).length,
    });

    const users = new Map<string, UserInfo>();
    const threadContent = new Map<string, string>();
    const threadUsers = new Map<string, Set<string>>();
    const messagesByThread = new Map<string, Map<string, Message>>();

    for (const row of files.filter(isMessagingDb)) {
      const src = basename(row.relativePath);
      let db: SqliteDb;
      try {
        db = await SqliteDb.openBuffer(ctx.read(row));
      } catch (err) {
        warnings.push(`Could not open ${row.relativePath}: ${err instanceof Error ? err.message : err}`);
        continue;
      }
      try {
        if (db.hasTable("users")) {
          for (const u of db.all<{ users__id: number; users__content: string }>(
            "SELECT users__id, users__content FROM users",
          )) {
            const c = safeParseJson(u.users__content);
            const rec = c && typeof c === "object" && !Array.isArray(c) ? (c as Record<string, unknown>) : {};
            const id = String(u.users__id);
            users.set(id, {
              id,
              name: typeof rec["first_name"] === "string" ? (rec["first_name"] as string) : users.get(id)?.name ?? null,
              avatarUrl: typeof rec["picture_url"] === "string" ? (rec["picture_url"] as string) : users.get(id)?.avatarUrl ?? null,
            });
          }
        }

        if (db.hasTable("threads")) {
          for (const t of db.all<{ threads__id: number; threads__content: string }>(
            "SELECT threads__id, threads__content FROM threads",
          )) {
            threadContent.set(String(t.threads__id), t.threads__content ?? "");
          }
        }

        if (db.hasTable("thread_users")) {
          for (const tu of db.all<{ thread_users__thread_id: number; thread_users__user_id: number }>(
            "SELECT thread_users__thread_id, thread_users__user_id FROM thread_users",
          )) {
            const tid = String(tu.thread_users__thread_id);
            if (!threadUsers.has(tid)) threadUsers.set(tid, new Set());
            threadUsers.get(tid)!.add(String(tu.thread_users__user_id));
          }
        }

        if (db.hasTable("messages")) {
          for (const m of db.all<{
            messages__server_id: string | null;
            messages__opaque_id: string | null;
            messages__thread_id: number;
            messages__user_id: number;
            messages__type: string;
            messages__content: string;
            messages__created_at: number;
          }>(
            "SELECT messages__server_id, messages__opaque_id, messages__thread_id, messages__user_id, messages__type, messages__content, messages__created_at FROM messages",
          )) {
            const tid = String(m.messages__thread_id);
            const senderId = String(m.messages__user_id);
            const key =
              m.messages__server_id ?? m.messages__opaque_id ?? `${tid}:${senderId}:${m.messages__created_at}`;
            const content = safeParseJson(m.messages__content);
            const msg: Message = {
              id: key,
              threadId: tid,
              senderId,
              senderName: users.get(senderId)?.name ?? null,
              isOwner: ownerId !== null && senderId === ownerId,
              type: m.messages__type,
              kind: messageKind(m.messages__type),
              text: extractText(content),
              timestamp: epochToIso(m.messages__created_at),
              source: src,
            };
            if (!messagesByThread.has(tid)) messagesByThread.set(tid, new Map());
            const bucket = messagesByThread.get(tid)!;
            if (!bucket.has(key)) bucket.set(key, msg);
            // record participation
            if (!threadUsers.has(tid)) threadUsers.set(tid, new Set());
            threadUsers.get(tid)!.add(senderId);
          }
        }
      } finally {
        db.close();
      }
    }

    // Backfill sender names now that all users are known.
    for (const bucket of messagesByThread.values()) {
      for (const msg of bucket.values()) {
        if (!msg.senderName) msg.senderName = users.get(msg.senderId)?.name ?? null;
      }
    }

    const conversations: Conversation[] = [];
    const threadIds = new Set<string>([...threadContent.keys(), ...messagesByThread.keys()]);
    for (const tid of threadIds) {
      const bucket = messagesByThread.get(tid);
      const messages = bucket
        ? [...bucket.values()].sort((a, b) => (a.timestamp ?? "").localeCompare(b.timestamp ?? ""))
        : [];
      const participantIds = threadUsers.get(tid) ?? new Set(messages.map((m) => m.senderId));
      const participants = [...participantIds].map(
        (id) => users.get(id) ?? { id, name: null, avatarUrl: null },
      );
      const counterpart =
        participants.find((p) => p.id !== ownerId && p.name) ??
        participants.find((p) => p.id !== ownerId) ??
        null;
      const booking = parseBooking(threadContent.get(tid) ?? "");
      const sources = [...new Set(messages.map((m) => m.source))];

      conversations.push({
        id: tid,
        inboxThreadId: null,
        counterpart,
        participants,
        booking,
        messageCount: messages.length,
        firstMessageAt: messages[0]?.timestamp ?? null,
        lastMessageAt: messages[messages.length - 1]?.timestamp ?? null,
        messages,
        sources,
      });
    }
    conversations.sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));

    // Inbox snapshot (full conversation list as the user saw it) + reservations.
    const inbox: InboxEntry[] = [];
    const inboxPosts: InboxPost[] = [];
    const reservationsById = new Map<string, Reservation>();
    let fullHistoryIds = new Set(conversations.filter((c) => c.messageCount > 0).map((c) => c.id));
    const ownerFirstName = ownerId ? users.get(ownerId)?.name ?? null : null;
    const ownerContext = ownerId
      ? { id: ownerId, avatarUrl: users.get(ownerId)?.avatarUrl ?? null }
      : null;
    const inboxToMessaging = new Map<string, string>();
    const messagingToInbox = new Map<string, string>();
    for (const row of files.filter(isInboxDb)) {
      const src = basename(row.relativePath);
      const role: InboxEntry["role"] = src.startsWith("guest") ? "guest" : src.startsWith("host") ? "host" : "unknown";
      let db: SqliteDb;
      try {
        db = await SqliteDb.openBuffer(ctx.read(row));
      } catch (err) {
        warnings.push(`Could not open inbox ${row.relativePath}: ${err instanceof Error ? err.message : err}`);
        continue;
      }
      try {
        if (!db.hasTable("threads")) continue;
        for (const t of db.all<{
          id: string;
          label: string | null;
          unread_flag: number;
          last_message: string | null;
          last_message_at: string | null;
          thread_json_string: string | null;
        }>("SELECT id, label, unread_flag, last_message, last_message_at, thread_json_string FROM threads")) {
          const threadId = String(t.id);
          const messagingId = t.thread_json_string
            ? messagingThreadIdFromBlob(t.thread_json_string)
            : null;
          if (messagingId) {
            inboxToMessaging.set(threadId, messagingId);
            messagingToInbox.set(messagingId, threadId);
          }
          inbox.push({
            threadId,
            messagingThreadId: messagingId,
            label: t.label ?? null,
            lastMessage: t.last_message ?? null,
            lastMessageAt: t.last_message_at ?? null,
            unread: !!t.unread_flag,
            role,
            hasFullHistory: fullHistoryIds.has(threadId),
            source: src,
          });

          if (t.thread_json_string) {
            const res = parseReservation(threadId, role, t.thread_json_string, ownerFirstName, ownerContext);
            if (res) {
              res.hasConversation = fullHistoryIds.has(threadId);
              // Prefer the entry with a confirmation code if the thread appears twice.
              const existing = reservationsById.get(threadId);
              if (!existing || (!existing.confirmationCode && res.confirmationCode)) {
                reservationsById.set(threadId, res);
              }
            }
          }
        }

        if (db.hasTable("posts")) {
          for (const p of db.all<{
            id: string;
            thread_id: string;
            user_id: string;
            created_at: string | null;
            post_json_string: string | null;
          }>("SELECT id, thread_id, user_id, created_at, post_json_string FROM posts")) {
            const post = parseInboxPost(p, src);
            if (post) inboxPosts.push(post);
          }
        }
      } finally {
        db.close();
      }
    }
    inbox.sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));

    // Merge inbox posts into conversations (often the only copy for some threads).
    const convoIndex = new Map(conversations.map((c) => [c.id, c] as const));
    for (const post of inboxPosts) {
      const text = post.text ?? post.statusText;
      if (!text) continue;

      let convo = convoIndex.get(post.threadId);
      if (!convo) {
        convo = {
          id: post.threadId,
          inboxThreadId: post.threadId,
          counterpart: null,
          participants: [],
          booking: { listingId: null, listingUrl: null, checkIn: post.checkIn, checkOut: post.checkOut, sidebarType: null },
          messageCount: 0,
          firstMessageAt: null,
          lastMessageAt: null,
          messages: [],
          sources: [post.source],
        };
        conversations.push(convo);
        convoIndex.set(post.threadId, convo);
      } else if (!convo.sources.includes(post.source)) {
        convo.sources.push(post.source);
      }

      const msg: Message = {
        id: `inbox-post:${post.id}`,
        threadId: post.threadId,
        senderId: post.senderId,
        senderName: users.get(post.senderId)?.name ?? null,
        isOwner: ownerId !== null && post.senderId === ownerId,
        type: post.statusText && !post.text ? "event_description" : "text",
        kind: post.text ? "message" : "system",
        text,
        timestamp: post.createdAt,
        source: `${post.source}#posts`,
      };
      if (!convo.messages.some((m) => m.id === msg.id)) {
        convo.messages.push(msg);
      }
    }
    for (const c of conversations) {
      c.messages.sort((a, b) => (a.timestamp ?? "").localeCompare(b.timestamp ?? ""));
      c.messageCount = c.messages.length;
      c.firstMessageAt = c.messages[0]?.timestamp ?? null;
      c.lastMessageAt = c.messages[c.messages.length - 1]?.timestamp ?? null;
    }
    fullHistoryIds = new Set(conversations.filter((c) => c.messageCount > 0).map((c) => c.id));
    for (const entry of inbox) entry.hasFullHistory = fullHistoryIds.has(entry.threadId);

    // Review reminders + reservation link ids from inbox posts.
    const reviewReminders = inboxPosts.filter(isReviewReminder).map((p) => reminderFromPost(p, ownerId));
    for (const rem of reviewReminders) {
      const res = reservationsById.get(rem.threadId);
      if (!res) continue;
      res.reviewReminderAt = rem.reminderAt;
      res.reviewReminderText = rem.reminderText;
      res.reservationLinkId = rem.reservationLinkId;
      if (!res.hostId && rem.hostId) {
        res.hostId = rem.hostId;
        res.hostProfileUrl = hostProfileUrlFor(rem.hostId);
      }
    }

    const confirmedByInbox = new Map<string, string>();
    const confirmedByMessaging = new Map<string, string>();
    for (const bucket of messagesByThread.values()) {
      for (const msg of bucket.values()) {
        if (!msg.text?.includes("Booking confirmed") || !msg.timestamp) continue;
        if (!confirmedByMessaging.has(msg.threadId)) confirmedByMessaging.set(msg.threadId, msg.timestamp);
      }
    }
    for (const post of inboxPosts) {
      const label = post.statusText ?? post.text ?? "";
      if (!label.includes("Booking confirmed") || !post.createdAt) continue;
      if (!confirmedByInbox.has(post.threadId)) confirmedByInbox.set(post.threadId, post.createdAt);
    }
    for (const res of reservationsById.values()) {
      const confirmed =
        (res.messagingThreadId ? confirmedByMessaging.get(res.messagingThreadId) : undefined) ??
        confirmedByInbox.get(res.threadId) ??
        null;
      if (confirmed) {
        res.bookedAt = confirmed;
        res.bookedAtSource = "confirmed";
      }
    }

    for (const res of reservationsById.values()) {
      res.hasConversation = fullHistoryIds.has(res.threadId);
      if (!res.hasConversation && res.messagingThreadId) {
        res.hasConversation = fullHistoryIds.has(res.messagingThreadId);
      }
    }

    // Link messaging conversations back to their inbox thread + confirmed stay.
    for (const c of conversations) {
      c.inboxThreadId = messagingToInbox.get(c.id) ?? c.inboxThreadId;
      if (!c.inboxThreadId && inboxToMessaging.has(c.id)) c.inboxThreadId = c.id;
    }

    // Enrich reservations with listing context recovered from the messaging-core
    // conversation (the inbox blob and the message thread sometimes each hold
    // half of the picture).
    const bookingByThread = new Map(conversations.map((c) => [c.id, c.booking] as const));
    const hostIdByThread = new Map<string, string>();
    const hostIdByName = new Map<string, string>();
    for (const c of conversations) {
      const cp = c.counterpart;
      if (!cp || (ownerId !== null && cp.id === ownerId)) continue;
      hostIdByThread.set(c.id, cp.id);
      if (cp.name) hostIdByName.set(cp.name, cp.id);
    }
    for (const res of reservationsById.values()) {
      const booking = bookingByThread.get(res.messagingThreadId ?? "") ?? bookingByThread.get(res.threadId);
      if (booking) {
        if (!res.listingId && booking.listingId) {
          res.listingId = booking.listingId;
          res.listingUrl = booking.listingUrl;
        }
        if (!res.checkIn && booking.checkIn) res.checkIn = booking.checkIn;
        if (!res.checkOut && booking.checkOut) res.checkOut = booking.checkOut;
      }
      if (res.checkIn && res.checkOut) res.nights = nightsBetween(res.checkIn, res.checkOut);
      if (!res.hostId) {
        const convoId = res.messagingThreadId ?? res.threadId;
        res.hostId =
          hostIdByThread.get(convoId) ??
          hostIdByThread.get(res.threadId) ??
          (res.hostName ? hostIdByName.get(res.hostName) ?? null : null);
      }
      if (res.hostId) res.hostProfileUrl = hostProfileUrlFor(res.hostId);
    }

    // Prefer messaging-thread host avatar when inbox cache picked the guest photo.
    const ownerAvatarUrl = ownerContext?.avatarUrl ?? null;
    for (const res of reservationsById.values()) {
      const wrongHostPhoto = ownerAvatarUrl && res.hostThumbnailUrl === ownerAvatarUrl;
      if (!wrongHostPhoto && res.hostThumbnailUrl) continue;
      const convoId = res.messagingThreadId ?? res.threadId;
      const cp = conversations.find((c) => c.id === convoId)?.counterpart;
      if (cp?.avatarUrl && cp.avatarUrl !== ownerAvatarUrl) {
        res.hostThumbnailUrl = cp.avatarUrl;
        if (!res.hostId && cp.id !== ownerId) {
          res.hostId = cp.id;
          res.hostProfileUrl = hostProfileUrlFor(cp.id);
        }
      } else if (wrongHostPhoto) {
        res.hostThumbnailUrl = null;
      }
    }

    // Prefer confirmed inbox stay dates over pre-booking sidebar dates on conversations.
    for (const c of conversations) {
      const inboxId = c.inboxThreadId ?? c.id;
      const res = reservationsById.get(inboxId);
      if (!res?.confirmationCode) continue;
      c.inboxThreadId = inboxId;
      c.booking = {
        listingId: res.listingId ?? c.booking.listingId,
        listingUrl: res.listingUrl ?? c.booking.listingUrl,
        checkIn: res.checkIn,
        checkOut: res.checkOut,
        sidebarType: c.booking.sidebarType ?? "GUEST_POSTBOOKING",
      };
    }

    const reservations = [...reservationsById.values()].sort((a, b) =>
      (b.checkIn ?? "").localeCompare(a.checkIn ?? ""),
    );

    const reviews: ReviewsExport = {
      note:
        "No written review text or star ratings are cached in this backup. Airbnb stores reviews server-side; the app only retained a system “Leave a review” reminder for one stay plus inbox message posts.",
      written: [],
      received: [],
      reminders: reviewReminders,
      inboxPosts,
    };

    const owner = ownerId ? users.get(ownerId) ?? { id: ownerId, name: null, avatarUrl: null } : null;
    const totalMessages = conversations.reduce((n, c) => n + c.messageCount, 0);

    const app = {
      id: airbnbPlugin.id,
      displayName: airbnbPlugin.displayName,
      description: airbnbPlugin.description,
      view: airbnbPlugin.view,
      generatedAt: new Date().toISOString(),
      owner,
      summary: {
        conversations: conversations.length,
        conversationsWithMessages: fullHistoryIds.size,
        messages: totalMessages,
        inboxThreads: inbox.length,
        reservations: reservations.length,
        confirmedBookings: reservations.filter((r) => r.confirmationCode).length,
        participants: users.size,
        reviewReminders: reviewReminders.length,
        reviewsWritten: 0,
        inboxPosts: inboxPosts.length,
      },
      sources: files.filter((f) => isMessagingDb(f) || isInboxDb(f)).map((f) => f.relativePath),
    };

    ctx.writeJson("app.json", app);
    ctx.writeJson("conversations.json", conversations);
    ctx.writeJson("inbox.json", inbox);
    ctx.writeJson("reservations.json", reservations);
    ctx.writeJson("reviews.json", reviews);

    return {
      id: airbnbPlugin.id,
      displayName: airbnbPlugin.displayName,
      description: airbnbPlugin.description,
      view: airbnbPlugin.view,
      ok: true,
      summary: app.summary,
      outputs: ["app.json", "conversations.json", "inbox.json", "reservations.json", "reviews.json"],
      warnings,
    };
  },
};
