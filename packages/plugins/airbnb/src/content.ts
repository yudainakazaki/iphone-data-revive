/**
 * Helpers for turning Airbnb's per-message `content` JSON into displayable text.
 *
 * Observed message types in this backup: text, event_description, bulletin,
 * multipart. We never fabricate text — if no human-readable field exists we
 * return null and let the viewer render a typed placeholder.
 */

export type ParsedJson = Record<string, unknown> | unknown[] | string | number | boolean | null;

export function safeParseJson(raw: string | null | undefined): ParsedJson {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ParsedJson;
  } catch {
    return null;
  }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const TEXT_FIELDS = ["body", "text", "message", "title", "link_text"] as const;

/**
 * Best-effort extraction of displayable text from a parsed content object.
 * Recurses into `multipart` sub_messages.
 */
export function extractText(content: ParsedJson): string | null {
  const rec = asRecord(content);
  if (!rec) return typeof content === "string" ? content : null;

  for (const f of TEXT_FIELDS) {
    const v = rec[f];
    if (typeof v === "string" && v.trim().length > 0) return v;
  }

  const sub = rec["sub_messages"];
  if (Array.isArray(sub)) {
    const parts = sub
      .map((s) => {
        const sr = asRecord(s);
        return extractText((sr?.["content"] as ParsedJson) ?? (s as ParsedJson));
      })
      .filter((t): t is string => !!t);
    if (parts.length) return parts.join("\n");
  }

  return null;
}

/** Classify a message into how the viewer should render it. */
export function messageKind(type: string): "message" | "system" {
  return type === "text" ? "message" : "system";
}
