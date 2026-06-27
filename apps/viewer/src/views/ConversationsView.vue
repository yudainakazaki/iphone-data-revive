<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { api } from "../api";
import type { AppManifest, Conversation, InboxEntry, Reservation } from "../types";

const props = defineProps<{ appId: string }>();

const manifest = ref<AppManifest | null>(null);
const conversations = ref<Conversation[]>([]);
const inbox = ref<InboxEntry[]>([]);
const reservations = ref<Reservation[]>([]);
const selectedId = ref<string | null>(null);
const tab = ref<"messages" | "trips">("messages");
const loading = ref(true);

function openConversation(threadId: string) {
  selectedId.value = threadId;
  tab.value = "messages";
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

// Merge inbox + conversations into one ordered thread list.
const threads = computed(() => {
  const ids = new Set<string>([...conversations.value.map((c) => c.id), ...inbox.value.map((e) => e.threadId)]);
  const rows = [...ids].map((id) => {
    const convo = convoById.value.get(id) ?? null;
    const entry = inbox.value.find((e) => e.threadId === id) ?? null;
    const title =
      convo?.counterpart?.name ?? entry?.label ?? `Thread ${id}`;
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
  const [m, c, i, r] = await Promise.all([
    api.appManifest(props.appId),
    api.conversations(props.appId),
    api.inbox(props.appId),
    api.reservations(props.appId).catch(() => [] as Reservation[]),
  ]);
  manifest.value = m;
  conversations.value = c;
  inbox.value = i;
  reservations.value = r;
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
    </div>

    <!-- Trips / booking history -->
    <div v-if="tab === 'trips'" class="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-6">
      <p class="mb-4 text-xs text-slate-500">
        Booking history reconstructed from Airbnb's inbox thread cache. Hosts/cities preserved as stored.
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
            <div v-if="r.createdAt"><span class="text-slate-400">Booked:</span> {{ fmtDay(r.createdAt) }}</div>
            <div v-if="r.confirmationCode" class="pt-0.5 font-mono text-slate-600">{{ r.confirmationCode }}</div>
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
              v-if="selected.booking.listingId || selected.booking.checkIn"
              class="mt-2 flex flex-wrap items-center gap-2 text-xs"
            >
              <span class="rounded-full bg-rose-100 px-2 py-0.5 text-rose-700">
                {{ selected.booking.sidebarType ?? "booking" }}
              </span>
              <a
                v-if="selected.booking.listingUrl"
                :href="selected.booking.listingUrl"
                target="_blank"
                class="text-rose-600 underline"
              >Listing #{{ selected.booking.listingId }}</a>
              <span v-if="selected.booking.checkIn" class="text-slate-600">
                {{ selected.booking.checkIn }} → {{ selected.booking.checkOut }}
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
