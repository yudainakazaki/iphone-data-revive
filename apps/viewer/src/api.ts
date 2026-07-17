import type {
  Account,
  AppManifest,
  Conversation,
  DbSchema,
  DbSummary,
  InboxEntry,
  MailboxCache,
  Reservation,
  ReviewsExport,
  TablePage,
  ViewerIndex,
} from "./types";

const DATA = "/data/plugins";

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error((body as { error?: string } | null)?.error ?? `Failed to load ${path}: ${res.status}`);
  }
  return (await res.json()) as T;
}

export const api = {
  // Recovered plugin artifacts (static files served from output/).
  index: () => getJson<ViewerIndex>(`${DATA}/index.json`),
  appManifest: (id: string) => getJson<AppManifest>(`${DATA}/${id}/app.json`),
  conversations: (id: string) => getJson<Conversation[]>(`${DATA}/${id}/conversations.json`),
  inbox: (id: string) => getJson<InboxEntry[]>(`${DATA}/${id}/inbox.json`),
  reservations: (id: string) => getJson<Reservation[]>(`${DATA}/${id}/reservations.json`),
  reviews: (id: string) => getJson<ReviewsExport>(`${DATA}/${id}/reviews.json`),
  accounts: (id: string) => getJson<Account[]>(`${DATA}/${id}/accounts.json`),
  mailboxes: (id: string) => getJson<MailboxCache[]>(`${DATA}/${id}/mailboxes.json`),

  // Live backend (decrypts on demand).
  overview: () => getJson<{ device: Record<string, string>; totals: { files: number; databases: number } }>(`/api/overview`),
  databases: (q = "") => getJson<DbSummary[]>(`/api/databases${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  dbSchema: (fileID: string) => getJson<DbSchema>(`/api/databases/${fileID}/schema`),
  dbTable: (fileID: string, table: string, limit: number, offset: number) =>
    getJson<TablePage>(`/api/databases/${fileID}/tables/${encodeURIComponent(table)}?limit=${limit}&offset=${offset}`),
  fileUrl: (fileID: string) => `/api/file/${fileID}`,
};
