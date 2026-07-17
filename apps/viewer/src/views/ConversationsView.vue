<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { api } from "../api";
import type { AppManifest, Conversation, InboxEntry, Reservation, ReviewsExport } from "../types";

const props = defineProps<{ appId: string }>();

const manifest = ref<AppManifest | null>(null);
const conversations = ref<Conversation[]>([]);
const inbox = ref<InboxEntry[]>([]);
const reservations = ref<Reservation[]>([]);
const reviews = ref<ReviewsExport | null>(null);
const selectedId = ref<string | null>(null);
const tab = ref<"messages" | "trips" | "reviews">("messages");
const loading = ref(true);

const reservationByThread = computed(() => {
  const m = new Map<string, Reservation>();
  for (const r of reservations.value) {
    m.set(r.threadId, r);
    if (r.messagingThreadId) m.set(r.messagingThreadId, r);
  }
  return m;
});

/** Resolve inbox or messaging thread id to the conversation that holds message history. */
function conversationIdForThread(threadId: string): string | null {
  if (convoById.value.has(threadId)) return threadId;
  const res = reservationByThread.value.get(threadId);
  if (res?.messagingThreadId && convoById.value.has(res.messagingThreadId)) {
    return res.messagingThreadId;
  }
  if (res?.threadId && convoById.value.has(res.threadId)) return res.threadId;
  for (const e of inbox.value) {
    if (e.threadId === threadId && e.messagingThreadId && convoById.value.has(e.messagingThreadId)) {
      return e.messagingThreadId;
    }
  }
  return null;
}

function openConversation(threadId: string) {
  selectedId.value = conversationIdForThread(threadId) ?? threadId;
  tab.value = "messages";
}

function linkedReservation(convo: Conversation | null): Reservation | undefined {
  if (!convo) return undefined;
  const inboxId = convo.inboxThreadId ?? convo.id;
  return reservationByThread.value.get(inboxId) ?? reservationByThread.value.get(convo.id);
}

function isInquiryBooking(convo: Conversation): boolean {
  const res = linkedReservation(convo);
  if (res?.confirmationCode) return false;
  return convo.booking.sidebarType === "GUEST_PREBOOKING";
}

function tripForReminder(threadId: string): Reservation | undefined {
  return reservationByThread.value.get(threadId);
}

function statusClass(status: string | null): string {
  const s = (status ?? "").toLowerCase();
  if (s.includes("cancel")) return "bg-red-100 text-red-700";
  if (s.includes("complete")) return "bg-slate-200 text-slate-700";
  if (s.includes("confirm")) return "bg-emerald-100 text-emerald-700";
  return "bg-slate-100 text-slate-600";
}

const convoById = computed(() => {
  const m = new Map<string, Conversation>();
  for (const c of conversations.value) m.set(c.id, c);
  return m;
});

// Merge inbox + conversations; dedupe when inbox row links to a messaging thread.
const threads = computed(() => {
  const convoIds = new Set(conversations.value.map((c) => c.id));
  const skipInbox = new Set<string>();
  for (const e of inbox.value) {
    if (e.messagingThreadId && convoIds.has(e.messagingThreadId)) skipInbox.add(e.threadId);
  }

  const ids = new Set<string>([
    ...conversations.value.map((c) => c.id),
    ...inbox.value.filter((e) => !skipInbox.has(e.threadId)).map((e) => e.threadId),
  ]);
  const rows = [...ids].map((id) => {
    const convo = convoById.value.get(id) ?? null;
    const entry =
      inbox.value.find((e) => e.threadId === id) ??
      inbox.value.find((e) => e.messagingThreadId === id) ??
      null;
    const res = reservationByThread.value.get(id) ?? (entry ? reservationByThread.value.get(entry.threadId) : undefined);
    const title =
      convo?.counterpart?.name ?? res?.hostName ?? entry?.label ?? `Thread ${id}`;
    const preview =
      convo?.messages.filter((m) => m.kind === "message" && m.text).slice(-1)[0]?.text ??
      entry?.lastMessage ??
      null;
    const at = convo?.lastMessageAt ?? entry?.lastMessageAt ?? null;
    return {
      id,
      title,
      preview,
      at,
      role: entry?.role ?? "guest",
      hasFull: !!convo && convo.messageCount > 0,
      avatar: convo?.counterpart?.avatarUrl ?? null,
    };
  });
  return rows.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
});

const selected = computed(() => (selectedId.value ? convoById.value.get(selectedId.value) ?? null : null));
const selectedThread = computed(() => threads.value.find((t) => t.id === selectedId.value) ?? null);

function fmt(ts: string | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleString();
}
function fmtDay(ts: string | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleDateString();
}

async function load() {
  loading.value = true;
  const [m, c, i, r, rv] = await Promise.all([
    api.appManifest(props.appId),
    api.conversations(props.appId),
    api.inbox(props.appId),
    api.reservations(props.appId).catch(() => [] as Reservation[]),
    api.reviews(props.appId).catch(() => null),
  ]);
  manifest.value = m;
  conversations.value = c;
  inbox.value = i;
  reservations.value = r;
  reviews.value = rv;
  selectedId.value = threads.value[0]?.id ?? null;
  loading.value = false;
}

onMounted(load);
watch(() => props.appId, load);
</script>

<template>
  <div class="flex h-full min-w-0 flex-col">
    <!-- App header -->
    <header class="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
      <div>
        <h2 class="text-base font-semibold text-slate-900">{{ manifest?.displayName ?? "Airbnb" }}</h2>
        <p class="text-xs text-slate-500">{{ manifest?.description }}</p>
      </div>
      <div v-if="manifest" class="flex gap-4 text-right text-xs text-slate-500">
        <div><span class="block text-base font-semibold text-slate-900">{{ manifest.summary.conversationsWithMessages }}</span>with history</div>
        <div><span class="block text-base font-semibold text-slate-900">{{ manifest.summary.messages }}</span>messages</div>
        <div><span class="block text-base font-semibold text-slate-900">{{ reservations.length }}</span>trips</div>
      </div>
    </header>

    <!-- Tabs -->
    <div class="flex gap-1 border-b border-slate-200 bg-white px-4">
      <button
        class="border-b-2 px-3 py-2 text-sm font-medium transition"
        :class="tab === 'messages' ? 'border-rose-500 text-rose-600' : 'border-transparent text-slate-500 hover:text-slate-700'"
        @click="tab = 'messages'"
      >
        Messages
      </button>
      <button
        class="border-b-2 px-3 py-2 text-sm font-medium transition"
        :class="tab === 'trips' ? 'border-rose-500 text-rose-600' : 'border-transparent text-slate-500 hover:text-slate-700'"
        @click="tab = 'trips'"
      >
        Trips ({{ reservations.length }})
      </button>
      <button
        class="border-b-2 px-3 py-2 text-sm font-medium transition"
        :class="tab === 'reviews' ? 'border-rose-500 text-rose-600' : 'border-transparent text-slate-500 hover:text-slate-700'"
        @click="tab = 'reviews'"
      >
        Reviews
        <span v-if="reviews && reviews.reminders.length" class="ml-1 text-[10px] text-slate-400">({{ reviews.reminders.length }} reminder{{ reviews.reminders.length === 1 ? "" : "s" }})</span>
      </button>
    </div>

    <!-- Reviews -->
    <div v-if="tab === 'reviews'" class="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-6">
      <div class="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
        {{ reviews?.note ?? "Loading…" }}
      </div>

      <section v-if="reviews && reviews.reminders.length" class="mb-6">
        <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Review reminders (not the review itself)</h3>
        <div class="grid gap-3 md:grid-cols-2">
          <div
            v-for="(rem, i) in reviews.reminders"
            :key="i"
            class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <p class="text-sm font-medium text-slate-900">{{ rem.reminderText }}</p>
            <p class="mt-1 text-xs text-slate-500">
              {{ rem.checkIn ?? "?" }} → {{ rem.checkOut ?? "?" }}
              <span v-if="rem.reminderAt"> · {{ fmtDay(rem.reminderAt) }}</span>
            </p>
            <dl class="mt-2 space-y-0.5 text-xs text-slate-500">
              <div v-if="tripForReminder(rem.threadId)?.city">
                <span class="text-slate-400">Stay:</span> {{ tripForReminder(rem.threadId)?.city }}
              </div>
              <div v-if="rem.hostId"><span class="text-slate-400">Host id:</span> {{ rem.hostId }}</div>
              <div v-if="rem.reservationLinkId"><span class="text-slate-400">Reservation link id:</span> {{ rem.reservationLinkId }}</div>
            </dl>
            <div class="mt-3 flex flex-wrap gap-3">
              <a
                v-if="tripForReminder(rem.threadId)?.hostProfileUrl"
                :href="tripForReminder(rem.threadId)!.hostProfileUrl!"
                target="_blank"
                class="text-xs font-medium text-rose-600 hover:underline"
              >Host profile →</a>
              <a
                v-else-if="tripForReminder(rem.threadId)?.listingUrl"
                :href="tripForReminder(rem.threadId)!.listingUrl!"
                target="_blank"
                class="text-xs font-medium text-rose-600 hover:underline"
              >Find host via listing →</a>
              <button class="text-xs font-medium text-rose-600 hover:underline" @click="openConversation(rem.threadId)">
                View thread →
              </button>
            </div>
          </div>
        </div>
      </section>

      <section v-if="reviews && reviews.inboxPosts.length" class="mb-6">
        <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Extra inbox messages ({{ reviews.inboxPosts.length }})</h3>
        <p class="mb-2 text-xs text-slate-500">Recovered from the inbox <code class="rounded bg-slate-100 px-1">posts</code> table — includes host messages not stored in messaging-core.</p>
        <div class="space-y-2">
          <div
            v-for="p in reviews.inboxPosts"
            :key="p.id"
            class="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm"
          >
            <div class="flex items-center justify-between gap-2 text-xs text-slate-400">
              <span>thread {{ p.threadId }} · user {{ p.senderId }}</span>
              <span>{{ fmt(p.createdAt) }}</span>
            </div>
            <p class="mt-1 whitespace-pre-wrap text-slate-700">{{ p.text ?? p.statusText }}</p>
          </div>
        </div>
      </section>

      <section>
        <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Written / received reviews</h3>
        <p class="text-sm text-slate-500">
          <template v-if="reviews && reviews.written.length === 0 && reviews.received.length === 0">
            None cached in this backup.
          </template>
        </p>
      </section>
    </div>

    <!-- Trips / booking history -->
    <div v-else-if="tab === 'trips'" class="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-6">
      <p class="mb-4 text-xs text-slate-500">
        Booking history reconstructed from Airbnb's inbox thread cache. Hosts/cities preserved as stored.
        <span class="mt-1 block text-slate-400">
          Codes like <span class="font-mono text-slate-500">HMAB83FAXS</span> are Airbnb
          <strong class="font-normal text-slate-500">confirmation codes</strong> — the reservation reference from your booking email or receipt.
        </span>
      </p>
      <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <div
          v-for="r in reservations"
          :key="r.threadId"
          class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <div v-if="r.listingThumbnailUrl" class="relative mb-3">
            <img
              :src="r.listingThumbnailUrl"
              referrerpolicy="no-referrer"
              class="h-32 w-full rounded-lg object-cover"
              :alt="r.listingName ?? r.city ?? 'listing'"
            />
            <img
              v-if="r.hostThumbnailUrl"
              :src="r.hostThumbnailUrl"
              referrerpolicy="no-referrer"
              class="absolute -bottom-2 left-2 h-10 w-10 rounded-full border-2 border-white object-cover shadow"
              :alt="r.hostName ?? 'host'"
              :title="r.hostName ?? 'Host'"
            />
          </div>
          <div class="flex items-start justify-between gap-2">
            <h3 class="text-sm font-semibold text-slate-900">{{ r.city ?? "Unknown location" }}</h3>
            <span class="rounded-full px-2 py-0.5 text-[10px] font-medium uppercase" :class="statusClass(r.canceledByHost ? 'cancelled' : r.status)">
              {{ r.canceledByHost ? "Host cancelled" : r.status ?? "—" }}
            </span>
          </div>
          <p v-if="r.listingName" class="mt-0.5 truncate text-xs text-slate-500" :title="r.listingName">
            {{ r.listingName }}
          </p>
          <p class="mt-1 text-sm text-slate-600">
            {{ r.checkIn ?? "?" }} → {{ r.checkOut ?? "?" }}
            <span v-if="r.nights !== null" class="text-slate-400">· {{ r.nights }} night{{ r.nights === 1 ? "" : "s" }}</span>
          </p>
          <dl class="mt-2 space-y-0.5 text-xs text-slate-500">
            <div v-if="r.publicAddress" :title="r.locationExact ? 'Exact location' : 'Approximate location (Airbnb does not cache the exact address pre-booking)'">
              <span class="text-slate-400">Area:</span> {{ r.publicAddress }}
              <span v-if="r.locationExact === false" class="text-slate-300">(approx.)</span>
            </div>
            <div v-if="r.roomType"><span class="text-slate-400">Type:</span> {{ r.roomType }}</div>
            <div v-if="r.totalPrice !== null"><span class="text-slate-400">Total:</span> {{ r.totalPrice }} {{ r.currency ?? "" }}</div>
            <div v-if="r.nightlyRate"><span class="text-slate-400">Rate:</span> {{ r.nightlyRate }} / night</div>
            <div v-if="r.hostName" class="flex items-center gap-1.5">
              <img
                v-if="r.hostThumbnailUrl && !r.listingThumbnailUrl"
                :src="r.hostThumbnailUrl"
                referrerpolicy="no-referrer"
                class="h-5 w-5 rounded-full object-cover"
                :alt="r.hostName"
              />
              <span><span class="text-slate-400">Host:</span> {{ r.hostName }}</span>
            </div>
            <div v-if="r.guests"><span class="text-slate-400">Guests:</span> {{ r.guests }}</div>
            <div v-else-if="r.personCapacity"><span class="text-slate-400">Sleeps:</span> up to {{ r.personCapacity }}</div>
            <div v-if="r.bookedAt">
              <span class="text-slate-400">Booked:</span> {{ fmtDay(r.bookedAt) }}
            </div>
            <div v-if="r.reviewReminderAt" class="text-amber-700">
              <span class="text-slate-400">Review prompt:</span> {{ r.reviewReminderText ?? "Leave a review" }} ({{ fmtDay(r.reviewReminderAt) }})
            </div>
            <div v-if="r.confirmationCode" class="pt-0.5">
              <span class="text-slate-400">Confirmation code:</span>
              <span class="font-mono text-slate-600" :title="'Airbnb reservation reference (' + r.confirmationCode + ')'">{{ r.confirmationCode }}</span>
            </div>
          </dl>
          <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
            <a
              v-if="r.hostProfileUrl"
              :href="r.hostProfileUrl"
              target="_blank"
              class="text-xs font-medium text-rose-600 hover:underline"
              :title="`Airbnb host profile #${r.hostId}`"
            >Host profile →</a>
            <a
              v-if="r.listingUrl"
              :href="r.listingUrl"
              target="_blank"
              class="text-xs font-medium hover:underline"
              :class="r.hostProfileUrl ? 'text-slate-500' : 'text-rose-600'"
              :title="r.hostProfileUrl ? undefined : 'Open the listing page — the host profile is linked from there'"
            >{{ r.hostProfileUrl ? `Listing #${r.listingId} →` : "Find host via listing →" }}</a>
            <button
              v-if="r.hasConversation"
              class="text-xs font-medium text-rose-600 hover:underline"
              @click="openConversation(r.threadId)"
            >
              View conversation →
            </button>
          </div>
        </div>
      </div>
      <p v-if="reservations.length === 0" class="text-sm text-slate-400">No reservations found.</p>
    </div>

    <div v-else class="flex min-h-0 flex-1">
      <!-- Thread list -->
      <ul class="w-80 shrink-0 overflow-y-auto border-r border-slate-200 bg-white">
        <li
          v-for="t in threads"
          :key="t.id"
          class="cursor-pointer border-b border-slate-100 px-4 py-3 hover:bg-slate-50"
          :class="selectedId === t.id ? 'bg-rose-50' : ''"
          @click="selectedId = t.id"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="truncate text-sm font-medium text-slate-900">{{ t.title }}</span>
            <span class="shrink-0 text-[10px] text-slate-400">{{ fmtDay(t.at) }}</span>
          </div>
          <p class="mt-0.5 truncate text-xs text-slate-500">{{ t.preview ?? "—" }}</p>
          <div class="mt-1 flex gap-1">
            <span class="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase text-slate-500">{{ t.role }}</span>
            <span
              v-if="!t.hasFull"
              class="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700"
              title="Full message history was not cached in this backup; only an inbox preview is available."
            >preview only</span>
          </div>
        </li>
      </ul>

      <!-- Conversation pane -->
      <section class="flex min-w-0 flex-1 flex-col bg-slate-50">
        <template v-if="selected">
          <!-- Thread header w/ booking -->
          <div class="border-b border-slate-200 bg-white px-6 py-3">
            <div class="flex items-center gap-3">
              <img
                v-if="selected.counterpart?.avatarUrl"
                :src="selected.counterpart.avatarUrl"
                class="h-9 w-9 rounded-full object-cover"
                referrerpolicy="no-referrer"
              />
              <div class="min-w-0">
                <h3 class="truncate text-sm font-semibold text-slate-900">
                  {{ selected.counterpart?.name ?? selectedThread?.title }}
                </h3>
                <p class="text-xs text-slate-500">{{ selected.messageCount }} messages</p>
              </div>
            </div>
            <div
              v-if="linkedReservation(selected)?.checkIn || selected.booking.listingId || (selected.booking.checkIn && !linkedReservation(selected)?.confirmationCode)"
              class="mt-2 flex flex-wrap items-center gap-2 text-xs"
            >
              <span
                class="rounded-full px-2 py-0.5"
                :class="isInquiryBooking(selected) ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-700'"
              >
                {{ isInquiryBooking(selected) ? "inquiry (not booked)" : (selected.booking.sidebarType ?? "booking") }}
              </span>
              <a
                v-if="(linkedReservation(selected)?.listingUrl ?? selected.booking.listingUrl)"
                :href="(linkedReservation(selected)?.listingUrl ?? selected.booking.listingUrl)!"
                target="_blank"
                class="text-rose-600 underline"
              >Listing #{{ linkedReservation(selected)?.listingId ?? selected.booking.listingId }}</a>
              <span v-if="linkedReservation(selected)?.checkIn ?? selected.booking.checkIn" class="text-slate-600">
                {{ linkedReservation(selected)?.checkIn ?? selected.booking.checkIn }}
                →
                {{ linkedReservation(selected)?.checkOut ?? selected.booking.checkOut }}
                <span v-if="linkedReservation(selected)?.confirmationCode" class="text-slate-400" title="Airbnb reservation reference">
                  · {{ linkedReservation(selected)!.confirmationCode }}
                </span>
              </span>
            </div>
          </div>

          <!-- Messages -->
          <div class="flex-1 space-y-2 overflow-y-auto px-6 py-4">
            <template v-for="m in selected.messages" :key="m.id">
              <div v-if="m.kind === 'system'" class="my-2 text-center">
                <span class="inline-block rounded-full bg-slate-200 px-3 py-1 text-[11px] text-slate-600">
                  {{ m.text ?? `· ${m.type} ·` }}
                </span>
              </div>
              <div v-else class="flex" :class="m.isOwner ? 'justify-end' : 'justify-start'">
                <div
                  class="max-w-[70%] rounded-2xl px-3 py-2 text-sm shadow-sm"
                  :class="m.isOwner ? 'bg-rose-500 text-white' : 'bg-white text-slate-800'"
                >
                  <p v-if="!m.isOwner" class="mb-0.5 text-[11px] font-medium text-slate-400">
                    {{ m.senderName ?? m.senderId }}
                  </p>
                  <p class="whitespace-pre-wrap break-words">{{ m.text }}</p>
                  <p class="mt-1 text-right text-[10px]" :class="m.isOwner ? 'text-rose-100' : 'text-slate-400'">
                    {{ fmt(m.timestamp) }}
                  </p>
                </div>
              </div>
            </template>

            <div v-if="selected.messageCount === 0" class="py-10 text-center text-sm text-slate-400">
              No message bodies were cached in the backup for this thread.
            </div>
          </div>
        </template>

        <div v-else-if="!loading" class="flex flex-1 items-center justify-center p-10 text-center text-sm text-slate-400">
          This thread appears in the inbox, but its full message history was not stored in the backup.
        </div>
        <div v-else class="flex flex-1 items-center justify-center text-sm text-slate-400">Loading…</div>
      </section>
    </div>
  </div>
</template>
