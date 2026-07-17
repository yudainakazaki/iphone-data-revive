export interface DeviceInfo {
  name?: string;
  productType?: string;
  productVersion?: string;
}

export interface AppSummaryEntry {
  id: string;
  displayName: string;
  description: string;
  view: string;
  summary: Record<string, string | number>;
  outputs: string[];
  warnings: string[];
}

export interface ViewerIndex {
  generatedAt: string;
  device: DeviceInfo;
  apps: AppSummaryEntry[];
}

export interface UserInfo {
  id: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface Booking {
  listingId: string | null;
  listingUrl: string | null;
  checkIn: string | null;
  checkOut: string | null;
  sidebarType: string | null;
}

export interface Message {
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

export interface Conversation {
  id: string;
  /** Inbox thread id when linked to a guest/host inbox row. */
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

export interface Reservation {
  threadId: string;
  /** Messaging-core thread id (`unified_message_thread_id`), when known. */
  messagingThreadId: string | null;
  role: "guest" | "host" | "unknown";
  confirmationCode: string | null;
  status: string | null;
  checkIn: string | null;
  checkOut: string | null;
  nights: number | null;
  statusCode: number | null;
  city: string | null;
  publicAddress: string | null;
  locationExact: boolean | null;
  listingId: string | null;
  listingUrl: string | null;
  listingName: string | null;
  roomType: string | null;
  personCapacity: number | null;
  guests: number | null;
  nightlyRate: string | null;
  nightlyRateAmount: number | null;
  totalPrice: number | null;
  currency: string | null;
  canceledByHost: boolean | null;
  threadCreatedAt: string | null;
  bookedAt: string | null;
  bookedAtSource: "confirmed" | "estimated" | null;
  listingThumbnailUrl: string | null;
  hostName: string | null;
  hostId: string | null;
  hostProfileUrl: string | null;
  hostThumbnailUrl: string | null;
  reservationLinkId: string | null;
  reviewReminderAt: string | null;
  reviewReminderText: string | null;
  hasConversation: boolean;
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

export interface ReviewsExport {
  note: string;
  written: unknown[];
  received: unknown[];
  reminders: ReviewReminder[];
  inboxPosts: InboxPost[];
}

export interface InboxEntry {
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

export interface Account {
  description: string | null;
  username: string | null;
  type: string;
  typeId: string | null;
  active: boolean;
  owningBundleId: string | null;
  addedAt: string | null;
  isMail: boolean;
}

export interface MailboxCache {
  account: string | null;
  source: string;
  separator: string | null;
  mailboxes: string[];
  capabilities: string[];
}

export interface DbSummary {
  fileID: string;
  domain: string;
  app: string | null;
  path: string;
  name: string;
  sizeBytes: number;
}

export interface ColumnInfo {
  name: string;
  type: string;
}

export interface TableInfo {
  name: string;
  rowCount: number;
  columns: ColumnInfo[];
  error?: string;
}

export interface DbSchema {
  database: DbSummary;
  tables: TableInfo[];
}

export interface TablePage {
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
  limit: number;
  offset: number;
}

export interface AppManifest {
  id: string;
  displayName: string;
  description: string;
  view: string;
  generatedAt: string;
  owner: UserInfo | null;
  summary: Record<string, number>;
  sources: string[];
}
