<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { Puzzle } from "lucide-vue-next";
import type { AgentExtensions } from "@sdk/api";
import type { FleetPackManifest, InstalledPack } from "@sdk/packs";
import { devicePackError, devicePacks, devicePacksLoaded, loadDevicePacks } from "../client/packRuntime";
import { agentHandle, agentState, attempt, device, online, refreshDetail } from "../client/store";
const data = shallowRef<AgentExtensions>();
const packs = computed(() => devicePacks(device.value?.id));
const packsLoaded = computed(() => devicePacksLoaded(device.value?.id));
const packError = computed(() => devicePackError(device.value?.id));
const busy = ref(false);
const corePacks = computed(() => packs.value.filter((pack) => pack.activation === "core"));
const agentPacks = computed(() => packs.value.filter((pack) => pack.activation === "agent"));

async function load() {
  const handle = agentHandle.value;
  data.value =
    handle && online.value
      ? (await handle.extensions().catch(() => undefined)) ?? data.value
      : undefined;
}
watch(
  [agentHandle, online, device, () => JSON.stringify(agentState.value.agent.extensions ?? null)],
  load,
  { immediate: true },
);

async function set(patch: { name: string; enabled: boolean } | { prompt: string; enabled: boolean }) {
  const handle = agentHandle.value;
  if (!handle || busy.value) return;
  busy.value = true;
  try {
    const next = await attempt(() => handle.setExtension(patch));
    if (next) data.value = next;
    void refreshDetail();
  } finally {
    busy.value = false;
  }
}

async function setPack(id: string, enabled: boolean) {
  const handle = agentHandle.value;
  if (!handle || busy.value) return;
  busy.value = true;
  try {
    const next = await attempt(() => handle.setPack(id, enabled));
    if (next) data.value = next;
    void refreshDetail();
  } finally {
    busy.value = false;
  }
}

async function setCorePack(id: string, active: boolean) {
  const deviceId = device.value?.id;
  if (!deviceId || busy.value) return;
  busy.value = true;
  try {
    await attempt(async () => {
      const response = await fetch(
        `/api/devices/${encodeURIComponent(deviceId)}/v1/packs/${encodeURIComponent(id)}/${active ? "activate" : "deactivate"}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        },
      );
      if (!response.ok)
        throw new Error((await response.json()).error?.message ?? `Pack operation failed (${response.status})`);
      await loadDevicePacks(deviceId);
    });
  } finally {
    busy.value = false;
  }
}

const packState = (id: string) => data.value?.packs.find((pack) => pack.id === id);
const packActive = (pack: InstalledPack) =>
  pack.activation === "core" ? pack.active === true : packState(pack.id)?.active === true;
const packPartial = (pack: InstalledPack) =>
  pack.activation === "agent" && packState(pack.id)?.partial === true;
const packGroups = (pack: FleetPackManifest) =>
  Object.entries(pack.components).filter(([, components]) => components.length);
</script>

<template>
  <div class="extensions-panel">
    <div class="panel-heading">
      <h2>Packs & extensions</h2>
      <Puzzle :size="18" />
    </div>
    <p class="hint">
      Core packs load capabilities for the whole device. Agent packs toggle their included extensions together for this agent.
      Individual extensions can still be changed separately; that makes the containing pack partial.
    </p>
    <p v-if="packError" class="message-error" role="alert">{{ packError }}</p>
    <h3>Core packs</h3>
    <article
      v-for="pack in corePacks"
      :key="pack.id"
      class="ext-card"
      :class="{ on: packActive(pack) }"
      :data-pack="pack.id"
    >
      <div class="ext-head">
        <div><strong>{{ pack.title }}</strong><code>{{ pack.id }} · v{{ pack.version }}</code></div>
        <button
          class="switch"
          role="switch"
          :class="{ on: packActive(pack) }"
          :aria-checked="packActive(pack)"
          :aria-label="`${packActive(pack) ? 'Deactivate' : 'Activate'} ${pack.title}`"
          :disabled="busy"
          @click="setCorePack(pack.id, !packActive(pack))"
        >
          <span />
        </button>
        <span class="hint">{{ pack.builtIn ? "Built in · core-wide" : "Installed · core-wide" }}</span>
      </div>
      <p>{{ pack.description }}</p>
      <p v-if="pack.requires?.length"><strong>Requires:</strong> {{ pack.requires.join(", ") }}</p>
      <p v-for="[kind, components] in packGroups(pack)" :key="kind">
        <strong>{{ kind }}:</strong> {{ components.map((item) => item.title).join(", ") }}
      </p>
    </article>
    <p v-if="packsLoaded && !corePacks.length" class="task-empty">This core has no core-wide packs installed.</p>

    <h3>Agent packs</h3>
    <article
      v-for="pack in agentPacks"
      :key="pack.id"
      class="ext-card"
      :class="{ on: packActive(pack), partial: packPartial(pack) }"
      :data-pack="pack.id"
    >
      <div class="ext-head">
        <div><strong>{{ pack.title }}</strong><code>{{ pack.id }} · v{{ pack.version }}</code></div>
        <button
          class="switch"
          role="checkbox"
          :class="{ on: packActive(pack) || packPartial(pack), partial: packPartial(pack) }"
          :aria-checked="packPartial(pack) ? 'mixed' : packActive(pack)"
          :aria-label="`${packPartial(pack) ? 'Complete' : packActive(pack) ? 'Deactivate' : 'Activate'} ${pack.title}`"
          :disabled="busy"
          @click="setPack(pack.id, !packActive(pack))"
        >
          <span />
        </button>
        <span class="hint">{{ pack.builtIn ? "Built in · per agent" : "Installed · per agent" }}</span>
      </div>
      <p>{{ pack.description }}</p>
      <p v-for="[kind, components] in packGroups(pack)" :key="kind">
        <strong>{{ kind }}:</strong> {{ components.map((item) => item.title).join(", ") }}
      </p>
      <small v-if="packPartial(pack)">Partially active: some member extensions were changed individually. Activate this pack to enable all members; deactivate it to disable all members.</small>
    </article>
    <p v-if="packsLoaded && !agentPacks.length" class="task-empty">This core has no per-agent packs.</p>

    <h3>Individual extensions</h3>
    <p class="hint">These switches apply only to the selected agent and can leave an agent pack partially active.</p>
    <p v-if="!data" class="task-empty">Loading extensions…</p>
    <article
      v-for="ext in data?.extensions ?? []"
      :key="ext.name"
      class="ext-card"
      :class="{ on: ext.enabled }"
      :data-extension="ext.name"
    >
      <div class="ext-head">
        <div>
          <strong>{{ ext.title }}</strong>
          <code>{{ ext.name }}</code>
        </div>
        <button
          class="switch"
          role="switch"
          :class="{ on: ext.enabled }"
          :aria-checked="ext.enabled"
          :aria-label="ext.title"
          :disabled="busy"
          @click="set({ name: ext.name, enabled: !ext.enabled })"
        >
          <span />
        </button>
      </div>
      <p>{{ ext.description }}</p>
      <ul v-if="ext.prompts" class="ext-prompts" :class="{ off: !ext.enabled }">
        <li v-for="p in ext.prompts" :key="p.id">
          <label>
            <input
              type="checkbox"
              :checked="p.enabled"
              :disabled="busy"
              @change="set({ prompt: p.id, enabled: ($event.target as HTMLInputElement).checked })"
            />
            <code>{{ p.id }}</code>
          </label>
          <span>{{ p.description }}</span>
          <details>
            <summary>View prompt</summary>
            <pre>{{ p.text }}</pre>
          </details>
        </li>
      </ul>
    </article>
  </div>
</template>
