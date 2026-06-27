<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { api } from "../api";
import type { DbSchema, DbSummary, TableInfo, TablePage } from "../types";

const databases = ref<DbSummary[]>([]);
const search = ref("");
const selectedDb = ref<DbSummary | null>(null);
const schema = ref<DbSchema | null>(null);
const selectedTable = ref<TableInfo | null>(null);
const page = ref<TablePage | null>(null);
const limit = ref(50);
const offset = ref(0);
const error = ref<string | null>(null);
const loadingDb = ref(false);
const loadingRows = ref(false);

const grouped = computed(() => {
  const m = new Map<string, DbSummary[]>();
  for (const d of databases.value) {
    const key = d.app ?? d.domain;
    if (!m.has(key)) m.set(key, []);
    m.get(key)!.push(d);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
});

function kb(n: number): string {
  return n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`;
}

async function loadDatabases() {
  databases.value = await api.databases(search.value.trim());
}

async function selectDb(db: DbSummary) {
  selectedDb.value = db;
  schema.value = null;
  selectedTable.value = null;
  page.value = null;
  error.value = null;
  loadingDb.value = true;
  try {
    schema.value = await api.dbSchema(db.fileID);
    const first = schema.value.tables.find((t) => t.rowCount > 0) ?? schema.value.tables[0] ?? null;
    if (first) await selectTable(first);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loadingDb.value = false;
  }
}

async function selectTable(t: TableInfo) {
  selectedTable.value = t;
  offset.value = 0;
  page.value = null;
  if (t.error) {
    error.value = `This table can't be read by the bundled SQLite engine: ${t.error}`;
    return;
  }
  await loadRows();
}

async function loadRows() {
  if (!selectedDb.value || !selectedTable.value) return;
  loadingRows.value = true;
  error.value = null;
  try {
    page.value = await api.dbTable(selectedDb.value.fileID, selectedTable.value.name, limit.value, offset.value);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loadingRows.value = false;
  }
}

function next() {
  if (!page.value) return;
  if (offset.value + limit.value < page.value.total) {
    offset.value += limit.value;
    void loadRows();
  }
}
function prev() {
  if (offset.value > 0) {
    offset.value = Math.max(0, offset.value - limit.value);
    void loadRows();
  }
}

function cell(v: unknown): { text: string; muted: boolean } {
  if (v === null || v === undefined) return { text: "NULL", muted: true };
  if (typeof v === "object" && v !== null && "$blob" in (v as object)) {
    const b = v as { $blob: number };
    return { text: `‹blob ${b.$blob} bytes›`, muted: true };
  }
  return { text: String(v), muted: false };
}

onMounted(loadDatabases);
watch(search, () => {
  void loadDatabases();
});
</script>

<template>
  <div class="flex h-full min-w-0">
    <!-- DB list -->
    <div class="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
      <div class="border-b border-slate-200 p-3">
        <input
          v-model="search"
          type="search"
          placeholder="Search databases…"
          class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm outline-none focus:border-rose-400"
        />
        <p class="mt-1 px-1 text-[11px] text-slate-400">{{ databases.length }} databases</p>
      </div>
      <div class="flex-1 overflow-y-auto p-2">
        <div v-for="[group, dbs] in grouped" :key="group" class="mb-2">
          <p class="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400 truncate" :title="group">
            {{ group }}
          </p>
          <button
            v-for="db in dbs"
            :key="db.fileID"
            class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-slate-100"
            :class="selectedDb?.fileID === db.fileID ? 'bg-indigo-50 ring-1 ring-indigo-200' : ''"
            @click="selectDb(db)"
          >
            <span class="min-w-0 flex-1 truncate text-xs text-slate-700" :title="db.path">{{ db.name }}</span>
            <span class="shrink-0 text-[10px] text-slate-400">{{ kb(db.sizeBytes) }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Tables -->
    <div class="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-slate-50">
      <div class="border-b border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600">
        Tables
      </div>
      <div v-if="loadingDb" class="p-3 text-xs text-slate-400">Decrypting & opening…</div>
      <div class="flex-1 overflow-y-auto p-2">
        <button
          v-for="t in schema?.tables ?? []"
          :key="t.name"
          class="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left hover:bg-white"
          :class="selectedTable?.name === t.name ? 'bg-white ring-1 ring-indigo-200' : ''"
          @click="selectTable(t)"
        >
          <span class="min-w-0 flex-1 truncate text-xs" :class="t.error ? 'text-slate-400 italic' : 'text-slate-700'">{{ t.name }}</span>
          <span
            class="shrink-0 rounded px-1.5 text-[10px]"
            :class="t.error ? 'bg-amber-100 text-amber-700' : 'bg-slate-200 text-slate-600'"
            :title="t.error ?? ''"
          >{{ t.error ? "n/a" : t.rowCount }}</span>
        </button>
        <p v-if="schema && schema.tables.length === 0" class="p-2 text-xs text-slate-400">No tables.</p>
      </div>
    </div>

    <!-- Rows -->
    <div class="flex min-w-0 flex-1 flex-col bg-white">
      <div v-if="error" class="m-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{{ error }}</div>

      <template v-if="selectedTable">
        <div class="flex items-center justify-between border-b border-slate-200 px-4 py-2">
          <div class="min-w-0">
            <h3 class="truncate text-sm font-semibold text-slate-900">
              {{ selectedDb?.name }} › {{ selectedTable.name }}
            </h3>
            <p class="text-[11px] text-slate-400">{{ selectedTable.columns.length }} columns · {{ page?.total ?? selectedTable.rowCount }} rows</p>
          </div>
          <div class="flex items-center gap-2 text-xs">
            <button class="rounded border border-slate-200 px-2 py-1 disabled:opacity-40" :disabled="offset === 0" @click="prev">Prev</button>
            <span class="text-slate-500" v-if="page">{{ offset + 1 }}–{{ offset + page.rows.length }} / {{ page.total }}</span>
            <button
              class="rounded border border-slate-200 px-2 py-1 disabled:opacity-40"
              :disabled="!page || offset + limit >= page.total"
              @click="next"
            >Next</button>
          </div>
        </div>

        <div class="min-h-0 flex-1 overflow-auto">
          <div v-if="loadingRows" class="p-4 text-xs text-slate-400">Loading rows…</div>
          <table v-else-if="page" class="w-full border-collapse text-xs">
            <thead class="sticky top-0 bg-slate-100">
              <tr>
                <th
                  v-for="c in page.columns"
                  :key="c"
                  class="border-b border-slate-200 px-3 py-2 text-left font-semibold text-slate-600 whitespace-nowrap"
                >
                  {{ c }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in page.rows" :key="i" class="even:bg-slate-50 hover:bg-indigo-50/40">
                <td
                  v-for="c in page.columns"
                  :key="c"
                  class="max-w-md truncate border-b border-slate-100 px-3 py-1.5 align-top"
                  :class="cell(row[c]).muted ? 'text-slate-400 italic' : 'text-slate-700'"
                  :title="cell(row[c]).text"
                >
                  {{ cell(row[c]).text }}
                </td>
              </tr>
              <tr v-if="page.rows.length === 0">
                <td class="px-3 py-6 text-center text-slate-400" :colspan="Math.max(1, page.columns.length)">Empty table.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <div v-else-if="!loadingDb" class="flex flex-1 items-center justify-center text-sm text-slate-400">
        Select a database to inspect its tables.
      </div>
    </div>
  </div>
</template>
