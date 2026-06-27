<script setup lang="ts">
import { onMounted, ref } from "vue";
import { api } from "./api";
import type { AppSummaryEntry, ViewerIndex } from "./types";
import AccountsView from "./views/AccountsView.vue";
import ConversationsView from "./views/ConversationsView.vue";
import DatabasesView from "./views/DatabasesView.vue";
import HomeView from "./views/HomeView.vue";

const index = ref<ViewerIndex | null>(null);
const selected = ref<AppSummaryEntry | null>(null);
const section = ref<"home" | "apps" | "databases">("home");
const error = ref<string | null>(null);

function selectApp(app: AppSummaryEntry) {
  selected.value = app;
  section.value = "apps";
}

function openAppById(id: string) {
  const app = index.value?.apps.find((a) => a.id === id) ?? null;
  if (app) selectApp(app);
}

onMounted(async () => {
  try {
    index.value = await api.index();
    selected.value = index.value.apps[0] ?? null;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
});
</script>

<template>
  <div class="flex h-full bg-slate-100 text-slate-800">
    <!-- Sidebar -->
    <aside class="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
      <button
        class="border-b border-slate-200 px-4 py-4 text-left transition hover:bg-slate-50"
        @click="section = 'home'"
      >
        <h1 class="text-sm font-semibold tracking-tight text-slate-900">iPhone Data Revive</h1>
        <p v-if="index" class="mt-0.5 text-xs text-slate-500">
          {{ index.device.name }} · {{ index.device.productType }} · iOS {{ index.device.productVersion }}
        </p>
      </button>

      <div class="flex gap-1 px-2 pt-2">
        <button
          class="flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition"
          :class="section === 'home' ? 'bg-slate-200 text-slate-800' : 'text-slate-500 hover:bg-slate-100'"
          @click="section = 'home'"
        >
          Home
        </button>
        <button
          class="flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition"
          :class="section === 'apps' ? 'bg-rose-100 text-rose-700' : 'text-slate-500 hover:bg-slate-100'"
          @click="section = 'apps'"
        >
          Apps
        </button>
        <button
          class="flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition"
          :class="section === 'databases' ? 'bg-indigo-100 text-indigo-700' : 'text-slate-500 hover:bg-slate-100'"
          @click="section = 'databases'"
        >
          Databases
        </button>
      </div>

      <nav v-show="section === 'apps'" class="flex-1 overflow-y-auto p-2">
        <p class="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Recovered apps
        </p>
        <button
          v-for="app in index?.apps ?? []"
          :key="app.id"
          class="mb-1 flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-slate-100"
          :class="selected?.id === app.id ? 'bg-rose-50 ring-1 ring-rose-200' : ''"
          @click="selectApp(app)"
        >
          <span
            class="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-pink-600 text-sm font-bold text-white"
          >
            {{ app.displayName.charAt(0) }}
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-slate-900">{{ app.displayName }}</span>
            <span class="block truncate text-xs text-slate-500">
              {{ app.view === 'accounts'
                ? `${app.summary.accounts ?? 0} accounts`
                : `${app.summary.conversations ?? app.summary.messages ?? "—"} conversations` }}
            </span>
          </span>
        </button>

        <p v-if="index && index.apps.length === 0" class="px-2 py-4 text-xs text-slate-500">
          No recovered apps yet. Run <code>npm run run-plugin</code>.
        </p>
      </nav>

      <div v-show="section === 'databases'" class="flex-1 overflow-y-auto p-3 text-xs text-slate-500">
        <p>
          Browse every decrypted SQLite database in the backup. Data is decrypted on demand by the
          local backend — nothing is exported.
        </p>
      </div>

      <div class="border-t border-slate-200 px-4 py-3 text-[11px] text-slate-400">
        Evidence-driven recovery · read-only
      </div>
    </aside>

    <!-- Main -->
    <main class="flex min-w-0 flex-1 flex-col">
      <HomeView
        v-if="section === 'home'"
        :index="index"
        @open-app="openAppById"
        @open-databases="section = 'databases'"
      />
      <DatabasesView v-else-if="section === 'databases'" />
      <template v-else>
        <div v-if="error" class="m-6 rounded-lg bg-red-50 p-4 text-sm text-red-700">
          {{ error }}
        </div>
        <ConversationsView
          v-else-if="selected && selected.view === 'conversations'"
          :app-id="selected.id"
          :key="selected.id"
        />
        <AccountsView
          v-else-if="selected && selected.view === 'accounts'"
          :app-id="selected.id"
          :key="selected.id"
        />
        <div v-else-if="selected" class="m-6 text-sm text-slate-500">
          No viewer registered for view “{{ selected.view }}”.
        </div>
        <div v-else class="flex flex-1 items-center justify-center text-sm text-slate-400">
          Loading…
        </div>
      </template>
    </main>
  </div>
</template>
