/**
 * Inbox `posts` table parsing.
 *
 * Rows store Swift debug dumps (like thread_json_string) in `post_json_string`.
 * These are often richer than the messaging-core cache — e.g. the Taipei thread
 * has 7 posts here but no bodies in messaging_core for that thread.
 */

export interface InboxPost {
  id: string;
  threadId: string;
  senderId: string;
  text: string | null;
  statusText: string | null;
  createdAt: string | null;
  linkId: string | null;
  linkType: string | null;
  checkIn: string | null;
  checkOut: string | null;
  source: string;
}

export interface ReviewReminder {
  threadId: string;
  reservationLinkId: string | null;
  reminderAt: string | null;
  reminderText: string;
  checkIn: string | null;
  checkOut: string | null;
  hostId: string | null;
}

export interface ReviewsExport {
  note: string;
  /** Reviews the guest wrote — none cached in this backup. */
  written: ReviewRecord[];
  /** Reviews the guest received as a host — N/A for guest-only backup. */
  received: ReviewRecord[];
  /** System prompts to leave a review (not the review itself). */
  reminders: ReviewReminder[];
  /** Extra inbox posts recovered (may include host messages not in messaging_core). */
  inboxPosts: InboxPost[];
}

export interface ReviewRecord {
  threadId: string | null;
  listingId: string | null;
  hostId: string | null;
  hostName: string | null;
  rating: number | null;
  text: string | null;
  createdAt: string | null;
  direction: "written" | "received";
}

function clean(val: string): string | null {
  const t = val.trim();
  if (t === "" || t === "<null>") return null;
  return t;
}

/** Match `AnyHashable("key"): value` in the Swift dump. */
function anyHashable(blob: string, key: string): string | null {
  const re = new RegExp(`AnyHashable\\("${key}"\\):\\s*([^,\\n}]+)`);
  const m = re.exec(blob);
  if (!m) return null;
  return clean(m[1]!);
}

export function parseInboxPost(
  row: {
    id: string;
    thread_id: string;
    user_id: string;
    created_at: string | null;
    post_json_string: string | null;
  },
  source: string,
): InboxPost | null {
  const blob = row.post_json_string ?? "";
  if (!blob) return null;
  return {
    id: String(row.id),
    threadId: String(row.thread_id),
    senderId: anyHashable(blob, "user_id") ?? String(row.user_id),
    text: anyHashable(blob, "message"),
    statusText: anyHashable(blob, "inline_status_text"),
    createdAt: anyHashable(blob, "created_at") ?? row.created_at ?? null,
    linkId: anyHashable(blob, "link_id"),
    linkType: anyHashable(blob, "link_type"),
    checkIn: anyHashable(blob, "checkin_date"),
    checkOut: anyHashable(blob, "checkout_date"),
    source,
  };
}

const REVIEW_REMINDER_RE = /leave a review/i;

export function isReviewReminder(post: InboxPost): boolean {
  return REVIEW_REMINDER_RE.test(post.statusText ?? "");
}

export function reminderFromPost(post: InboxPost, ownerId: string | null): ReviewReminder {
  const hostId = ownerId && post.senderId !== ownerId ? post.senderId : null;
  return {
    threadId: post.threadId,
    reservationLinkId: post.linkId,
    reminderAt: post.createdAt,
    reminderText: post.statusText ?? "Leave a review",
    checkIn: post.checkIn,
    checkOut: post.checkOut,
    hostId,
  };
}
