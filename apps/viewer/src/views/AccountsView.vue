<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { api } from "../api";
import type { Account, AppManifest, MailboxCache } from "../types";

const props = defineProps<{ appId: string }>();

const manifest = ref<AppManifest | null>(null);
const accounts = ref<Account[]>([]);
const mailboxes = ref<MailboxCache[]>([]);
const loading = ref(true);

const mailAccounts = computed(() => accounts.value.filter((a) => a.isMail));
const otherAccounts = computed(() => accounts.value.filter((a) => !a.isMail));

function fmtDay(ts: string | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleDateString();
}

async function load() {
  loading.value = true;
  const [m, a, mb] = await Promise.all([
    api.appManifest(props.appId),
    api.accounts(props.appId).catch(() => [] as Account[]),
    api.mailboxes(props.appId).catch(() => [] as MailboxCache[]),
  ]);
  manifest.value = m;
  accounts.value = a;
  mailboxes.value = mb;
  loading.value = false;
}

onMounted(load);
watch(() => props.appId, load);
</script>

<template>
  <div class="flex h-full min-w-0 flex-col">
    <header class="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
      <div>
        <h2 class="text-base font-semibold text-slate-900">{{ manifest?.displayName ?? "Accounts & Mail" }}</h2>
        <p class="text-xs text-slate-500">Accounts configured on the device</p>
      </div>
      <div v-if="manifest" class="flex gap-4 text-right text-xs text-slate-500">
        <div><span class="block text-base font-semibold text-slate-900">{{ manifest.summary.accounts }}</span>accounts</div>
        <div><span class="block text-base font-semibold text-slate-900">{{ manifest.summary.mailAccounts }}</span>mail</div>
        <div><span class="block text-base font-semibold text-slate-900">{{ manifest.summary.mailboxes }}</span>folders</div>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-6">
      <!-- Honesty banner -->
      <div class="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
        <strong>No email messages exist in this backup.</strong>
        iOS excludes the Apple Mail message store (<code>Library/Mail</code>) from backups for data protection,
        and no Gmail app is installed. What's shown below is account <em>configuration</em> and the IMAP mailbox
        folder skeleton — not message contents.
      </div>

      <!-- Mail accounts -->
      <section v-if="mailAccounts.length" class="mb-6">
        <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Mail accounts</h3>
        <div class="grid gap-3 md:grid-cols-2">
          <div
            v-for="(a, i) in mailAccounts"
            :key="i"
            class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <h4 class="truncate text-sm font-semibold text-slate-900">{{ a.username ?? a.description ?? "(unnamed)" }}</h4>
                <p class="text-xs text-slate-500">{{ a.type }}</p>
              </div>
              <span
                class="rounded-full px-2 py-0.5 text-[10px] font-medium uppercase"
                :class="a.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'"
              >{{ a.active ? "active" : "inactive" }}</span>
            </div>
            <dl class="mt-2 space-y-0.5 text-xs text-slate-500">
              <div v-if="a.description"><span class="text-slate-400">Description:</span> {{ a.description }}</div>
              <div v-if="a.addedAt"><span class="text-slate-400">Added:</span> {{ fmtDay(a.addedAt) }}</div>
              <div v-if="a.owningBundleId" class="truncate font-mono text-slate-400">{{ a.owningBundleId }}</div>
            </dl>
          </div>
        </div>

        <!-- Mailbox folder structure -->
        <div v-if="mailboxes.length" class="mt-3">
          <div
            v-for="(mb, i) in mailboxes"
            :key="i"
            class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <h4 class="text-sm font-semibold text-slate-900">
              Mailbox folders<span v-if="mb.account" class="font-normal text-slate-500"> · {{ mb.account }}</span>
            </h4>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <span
                v-for="name in mb.mailboxes"
                :key="name"
                class="rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-700"
              >{{ name }}</span>
            </div>
            <p v-if="mb.capabilities.length" class="mt-2 text-[11px] text-slate-400">
              Server: {{ mb.capabilities.join(" · ") }}
            </p>
            <p class="mt-1 text-[11px] text-slate-400">
              Folders only — no messages are stored in the backup.
            </p>
          </div>
        </div>
      </section>

      <!-- All other accounts -->
      <section>
        <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">All accounts</h3>
        <div class="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table class="w-full text-left text-sm">
            <thead class="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th class="px-4 py-2 font-medium">Type</th>
                <th class="px-4 py-2 font-medium">Username</th>
                <th class="px-4 py-2 font-medium">Description</th>
                <th class="px-4 py-2 font-medium">Added</th>
                <th class="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(a, i) in accounts" :key="i" class="border-b border-slate-100 last:border-0">
                <td class="px-4 py-2">
                  {{ a.type }}
                  <span v-if="a.isMail" class="ml-1 rounded bg-rose-100 px-1 text-[10px] text-rose-600">mail</span>
                </td>
                <td class="px-4 py-2 text-slate-600">{{ a.username ?? "—" }}</td>
                <td class="px-4 py-2 text-slate-600">{{ a.description ?? "—" }}</td>
                <td class="px-4 py-2 text-slate-500">{{ fmtDay(a.addedAt) || "—" }}</td>
                <td class="px-4 py-2">
                  <span
                    class="rounded-full px-2 py-0.5 text-[10px] font-medium uppercase"
                    :class="a.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'"
                  >{{ a.active ? "active" : "inactive" }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!loading && accounts.length === 0" class="mt-3 text-sm text-slate-400">No accounts found.</p>
        <p v-if="otherAccounts.length === 0 && mailAccounts.length" class="mt-2 text-xs text-slate-400"></p>
      </section>
    </div>
  </div>
</template>
