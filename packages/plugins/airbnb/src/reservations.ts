/**
 * Reservation / booking-history extraction.
 *
 * Airbnb's inbox databases (guest_inbox / host_inbox) store each thread's rich
 * payload in a `thread_json_string` column — but it is NOT JSON. It is the Swift
 * runtime *debug description* of a dictionary, e.g.:
 *
 *   Optional([AnyHashable("status_string"): Confirmed,
 *     AnyHashable("inquiry_reservation"): { "confirmation_code" = HM4N3KKTPF;
 *       "check_in" = "2018-07-12"; "localized_city" = Pflugerville; ... }])
 *
 * There is no structured store of past bookings anywhere else in the backup, so
 * we extract the well-defined scalar fields (dates, confirmation code, city,
 * status) from this dump with targeted, conservative regexes. We never invent
 * values — a field that is absent or "<null>" becomes null.
 */

export interface Reservation {
  threadId: string;
  role: "guest" | "host" | "unknown";
  confirmationCode: string | null;
  status: string | null;
  /** Airbnb's numeric reservation status code, when present. */
  statusCode: number | null;
  checkIn: string | null;
  checkOut: string | null;
  nights: number | null;
  city: string | null;
  /** Approximate, city/region-level address Airbnb caches pre-booking (exact address is not stored). */
  publicAddress: string | null;
  /** Whether Airbnb considered the cached location exact (0 here for all stays). */
  locationExact: boolean | null;
  listingId: string | null;
  /** Public listing URL reconstructed from the listing id. */
  listingUrl: string | null;
  listingName: string | null;
  /** Human-readable room type, e.g. "Private room" (from room_type_category). */
  roomType: string | null;
  personCapacity: number | null;
  /** Number of guests on the booking, when recorded. */
  guests: number | null;
  /** Cached nightly rate as displayed, e.g. "$65" (from the listing's `rate` block). */
  nightlyRate: string | null;
  /** Numeric nightly rate amount, e.g. 65. */
  nightlyRateAmount: number | null;
  /** Total trip price in the native currency, when cached (`price_native`). */
  totalPrice: number | null;
  /** ISO currency code for the cached prices, when present (`native_currency`). */
  currency: string | null;
  /** Whether the stay was cancelled by the host (`is_canceled_by_host`). */
  canceledByHost: boolean | null;
  /** When the thread/inquiry was created (ISO 8601), Airbnb's `created_at`. */
  createdAt: string | null;
  /** Listing (place) photo URL from the inbox cache, when present. */
  listingThumbnailUrl: string | null;
  /** Best-effort counterpart (host) name: first non-owner first_name in the payload. */
  hostName: string | null;
  /** Numeric Airbnb user id for the host, when recoverable (legacy avatar URL or messaging thread). */
  hostId: string | null;
  /** Public host profile URL (`users/show/<id>`), when {@link hostId} is known. */
  hostProfileUrl: string | null;
  /** Host profile photo URL, when present. */
  hostThumbnailUrl: string | null;
  /** True when this thread also has full recovered message history. */
  hasConversation: boolean;
}

/**
 * Decode the Swift dump's non-ASCII escapes. CoreFoundation renders these as
 * `\U016b` (uppercase U + 4 hex), unlike JSON's lowercase `\u`.
 */
function decodeSwift(s: string): string {
  return s.replace(/\\U([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

function clean(val: string): string | null {
  const t = decodeSwift(val).trim();
  return t === "" || t === "<null>" ? null : t;
}

/**
 * Match `"key" = "quoted"` or `"key" = bareword;` in the NSDictionary dump and
 * return the first *non-null* value. The dump often declares a key as `<null>`
 * in one branch (e.g. an empty upsell card) and carries the real value in
 * another, so we skip nulls rather than stopping at the first textual match.
 */
function nested(blob: string, key: string): string | null {
  const re = new RegExp(`"${key}"\\s*=\\s*(?:"([^"]*)"|([^;\\n]*));`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(blob))) {
    const v = clean(m[1] ?? m[2] ?? "");
    if (v !== null) return v;
  }
  return null;
}

/** Pull a field from inside the listing's `rate = { … }` block (nightly price). */
function rateField(blob: string, field: string): string | null {
  const block = /\brate\s*=\s*\{([^}]*)\}/.exec(blob);
  if (!block) return null;
  return nested(block[1]!, field);
}

const ROOM_TYPES: Record<string, string> = {
  private_room: "Private room",
  entire_home: "Entire home/apt",
  shared_room: "Shared room",
  hotel_room: "Hotel room",
};

function humanizeRoomType(v: string | null): string | null {
  if (v === null) return null;
  return ROOM_TYPES[v] ?? v;
}

/** Legacy avatars embed the numeric user id: `im/users/<id>/profile_pic/…`. */
export function hostIdFromAvatar(url: string | null): string | null {
  if (!url) return null;
  const m = /\/im\/users\/(\d+)\//.exec(url);
  return m?.[1] ?? null;
}

/** First legacy `im/users/<id>` avatar anywhere in an inbox thread blob. */
function hostIdFromBlob(blob: string): string | null {
  for (const m of blob.matchAll(/"(?:thumbnail_url|picture_url)"\s*=\s*"([^"]+)"/g)) {
    const id = hostIdFromAvatar(m[1]!);
    if (id) return id;
  }
  return null;
}

export function hostProfileUrlFor(id: string | null): string | null {
  return id ? `https://www.airbnb.com/users/show/${id}` : null;
}

/** Match top-level `AnyHashable("key"): value` (value up to comma/brace). */
function anyHashable(blob: string, key: string): string | null {
  const re = new RegExp(`AnyHashable\\("${key}"\\):\\s*([^,\\n}]+)`);
  const m = re.exec(blob);
  if (!m) return null;
  return clean(m[1]!);
}

function toInt(v: string | null): number | null {
  if (v === null) return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

function nightsBetween(checkIn: string | null, checkOut: string | null): number | null {
  if (!checkIn || !checkOut) return null;
  const a = Date.parse(checkIn);
  const b = Date.parse(checkOut);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const n = Math.round((b - a) / 86_400_000);
  return n >= 0 ? n : null;
}

/**
 * Parse a single inbox thread blob into a Reservation, or null if it carries no
 * booking signal at all (e.g. a pure inquiry with no dates or code).
 */
export function parseReservation(
  threadId: string,
  role: Reservation["role"],
  blob: string,
  ownerFirstName: string | null,
): Reservation | null {
  const confirmationCode = nested(blob, "confirmation_code");
  const checkIn = nested(blob, "check_in");
  const checkOut = nested(blob, "check_out");
  if (!confirmationCode && !checkIn && !checkOut) return null;

  // First non-null listing-ish name.
  let listingName: string | null = null;
  for (const m of blob.matchAll(/\bname\s*=\s*"([^"]+)"/g)) {
    const v = clean(m[1] ?? "");
    if (v) {
      listingName = v;
      break;
    }
  }

  // Host name: first first_name that isn't the owner.
  let hostName: string | null = null;
  for (const m of blob.matchAll(/"first_name"\s*=\s*(?:"([^"]+)"|([^;\n]+));/g)) {
    const name = clean(m[1] ?? m[2] ?? "");
    if (name && name !== ownerFirstName) {
      hostName = name;
      break;
    }
  }

  const listingId = nested(blob, "listing_i_d") ?? nested(blob, "listing_id");
  const nightlyRate = rateField(blob, "amount_formatted");
  const nightlyRateAmount = (() => {
    const n = parseFloat(rateField(blob, "amount") ?? "");
    return Number.isFinite(n) ? n : null;
  })();
  const totalPrice = (() => {
    const n = parseFloat(nested(blob, "price_native") ?? "");
    return Number.isFinite(n) ? n : null;
  })();
  const canceledByHostRaw = nested(blob, "is_canceled_by_host");

  // Classify image URLs. Airbnb has two avatar formats — `im/users/<id>/…` and
  // `im/pictures/user/<uuid>` — while listing photos are `im/pictures/<uuid>`
  // with no `user/` segment.
  const isAvatar = (u: string): boolean => /\/im\/users\//.test(u) || /\/im\/pictures\/user\//.test(u);
  let listingThumbnailUrl: string | null = null;
  let hostThumbnailUrl: string | null = null;
  for (const m of blob.matchAll(/"(?:thumbnail_url|picture_url)"\s*=\s*"([^"]+)"/g)) {
    const url = m[1]!;
    if (isAvatar(url)) {
      hostThumbnailUrl ??= url;
    } else if (/\/im\/pictures\//.test(url)) {
      listingThumbnailUrl ??= url;
    }
  }

  const hostId = hostIdFromBlob(blob);

  return {
    threadId,
    role,
    confirmationCode,
    status: anyHashable(blob, "status_string") ?? anyHashable(blob, "status"),
    statusCode: toInt(nested(blob, "status_code")),
    checkIn,
    checkOut,
    nights: nightsBetween(checkIn, checkOut),
    city: nested(blob, "localized_city"),
    publicAddress: nested(blob, "public_address"),
    locationExact: ((): boolean | null => {
      const v = nested(blob, "is_location_exact");
      return v === null ? null : v === "1";
    })(),
    listingId,
    listingUrl: listingId ? `https://www.airbnb.com/rooms/${listingId}` : null,
    listingName,
    roomType: humanizeRoomType(nested(blob, "room_type_category")),
    personCapacity: toInt(nested(blob, "person_capacity")),
    guests: toInt(nested(blob, "number_of_guests")),
    nightlyRate,
    nightlyRateAmount,
    totalPrice,
    currency: nested(blob, "native_currency"),
    canceledByHost: canceledByHostRaw === null ? null : canceledByHostRaw === "1",
    createdAt: nested(blob, "created_at"),
    listingThumbnailUrl,
    hostName,
    hostId,
    hostProfileUrl: hostProfileUrlFor(hostId),
    hostThumbnailUrl,
    hasConversation: false,
  };
}
