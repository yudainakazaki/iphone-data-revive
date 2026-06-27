<script setup lang="ts">
import { onMounted, ref } from "vue";
import { api } from "../api";
import type { AppSummaryEntry, ViewerIndex } from "../types";

defineProps<{ index: ViewerIndex | null }>();
const emit = defineEmits<{
  (e: "open-app", id: string): void;
  (e: "open-databases"): void;
}>();

const dbCount = ref<number | null>(null);
const fileCount = ref<number | null>(null);
const backendError = ref<string | null>(null);

function summaryLine(app: AppSummaryEntry): string {
  const s = app.summary;
  const parts: string[] = [];
  if (s.conversations !== undefined) parts.push(`${s.conversations} conversations`);
  if (s.messages !== undefined) parts.push(`${s.messages} messages`);
  if (s.reservations !== undefined) parts.push(`${s.reservations} trips`);
  if (s.accounts !== undefined) parts.push(`${s.accounts} accounts`);
  if (s.mailAccounts !== undefined) parts.push(`${s.mailAccounts} mail`);
  return parts.join(" · ") || app.description;
}

onMounted(async () => {
  try {
    const o = await api.overview();
    dbCount.value = o.totals.databases;
    fileCount.value = o.totals.files;
  } catch (e) {
    backendError.value = e instanceof Error ? e.message : String(e);
  }
});
</script>

<template>
  <div class="h-full overflow-y-auto">
    <!-- Hero -->
    <div class="border-b border-slate-200 bg-white px-8 py-8">
      <h1 class="text-2xl font-bold tracking-tight text-slate-900">iPhone Data Revive</h1>
      <p class="mt-1 text-sm text-slate-500">
        A browsable archive reconstructed from a recovered, encrypted iPhone backup.
      </p>
      <div v-if="index" class="mt-4 flex flex-wrap gap-3">
        <span class="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">
          {{ index.device.name }}
        </span>
        <span class="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">
          {{ index.device.productType }} · iOS {{ index.device.productVersion }}
        </span>
        <span v-if="fileCount !== null" class="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">
          {{ fileCount.toLocaleString() }} files
        </span>
        <span v-if="dbCount !== null" class="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">
          {{ dbCount }} databases
        </span>
      </div>
    </div>

    <div class="px-8 py-6">
      <!-- Recovered apps -->
      <section>
        <h2 class="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Recovered apps</h2>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <button
            v-for="app in index?.apps ?? []"
            :key="app.id"
            class="group flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:border-rose-300 hover:shadow-md"
            @click="emit('open-app', app.id)"
          >
            <span
              class="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-pink-600 text-lg font-bold text-white"
            >
              {{ app.displayName.charAt(0) }}
            </span>
            <h3 class="mt-3 text-base font-semibold text-slate-900">{{ app.displayName }}</h3>
            <p class="mt-1 text-xs text-slate-500">{{ summaryLine(app) }}</p>
            <span class="mt-4 text-xs font-medium text-rose-600 group-hover:underline">Open →</span>
          </button>

          <p v-if="index && index.apps.length === 0" class="text-sm text-slate-500">
            No recovered apps yet. Run <code class="rounded bg-slate-100 px-1">npm run run-plugin</code>.
          </p>
        </div>
      </section>

      <!-- Explore -->
      <section class="mt-8">
        <h2 class="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Explore</h2>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <button
            class="group flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:border-indigo-300 hover:shadow-md"
            @click="emit('open-databases')"
          >
            <span class="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-lg font-bold text-white">
              DB
            </span>
            <h3 class="mt-3 text-base font-semibold text-slate-900">Databases</h3>
            <p class="mt-1 text-xs text-slate-500">
              Browse every decrypted SQLite database, table by table.
              <span v-if="dbCount !== null">({{ dbCount }} databases)</span>
            </p>
            <span class="mt-4 text-xs font-medium text-indigo-600 group-hover:underline">Open explorer →</span>
          </button>
        </div>
        <p v-if="backendError" class="mt-3 text-xs text-amber-600">
          Database explorer needs the local backend running: <code class="rounded bg-slate-100 px-1">npm run backend</code>
          ({{ backendError }})
        </p>
      </section>
    </div>
  </div>
</template>
