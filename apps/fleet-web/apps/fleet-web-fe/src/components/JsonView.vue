<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, nextTick, ref, watch } from "vue";
import { ListTree, Code, Table } from "@lucide/vue";
import { parseJson, jsonTokens, exceedsJsonDepth } from "../client/jsonPresentation";
const props = defineProps<{ text: string; depth?: number }>();
const mode = ref("Tree");
const expanded = ref(new Map<string, boolean>());
const tooDeep = computed(() => exceedsJsonDepth(props.text));
const parsed = computed(() =>
  props.text.length <= 200000 && !tooDeep.value ? parseJson(props.text) : undefined,
);
const entries = computed(() =>
  parsed.value && parsed.value.value !== null && typeof parsed.value.value === "object"
    ? Object.entries(parsed.value.value)
    : [],
);
const rows = computed(() =>
  Array.isArray(parsed.value?.value) &&
  parsed.value.value.length > 0 &&
  parsed.value.value.length <= 100 &&
  parsed.value.value.every((v) => v && typeof v === "object" && !Array.isArray(v))
    ? (parsed.value.value as Record<string, unknown>[])
    : [],
);
const columns = computed(() => [...new Set(rows.value.flatMap(Object.keys))].slice(0, 20));
const modes = computed(() => rows.value.length ? ['Tree', 'Raw', 'Table'] : ['Tree', 'Raw']);
const switcher = ref<HTMLElement>();
watch(modes, tabs => { if (!tabs.includes(mode.value)) mode.value = 'Tree'; });
function navigateModes(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const tabs = modes.value;
  const current = tabs.indexOf(mode.value);
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
    : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  mode.value = tabs[index];
  void nextTick(() => switcher.value?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus());
}
const stringify = (value: unknown) => JSON.stringify(value, null, 2);
</script>
<template>
  <section class="json-view">
    <div v-if="parsed && !depth" ref="switcher" class="json-mode-switcher" role="radiogroup" aria-label="JSON view" @keydown="navigateModes">
      <FleetButton variant="ghost" role="radio"
        v-for="tab in modes"
        :key="tab"
        :aria-checked="mode === tab"
        :tabindex="mode === tab ? 0 : -1"
        @click="mode = tab"
      >
        <component :is="tab === 'Tree' ? ListTree : tab === 'Raw' ? Code : Table" :size="14" aria-hidden="true" /><span>{{ tab }}</span>
      </FleetButton>
    </div>
    <p v-if="!parsed && text.length > 200000">
      Large payload: raw view only (200,000 character limit).
    </p>
    <p v-if="tooDeep">Deep payload: raw view only (64 nesting levels maximum).</p>
    <p v-if="(depth ?? 0) >= 6">Depth limit reached (6 levels): full subtree shown as raw text.</p>
    <p v-if="entries.length > 100">Expansion limited to 100 fields; complete raw text follows.</p>
    <p v-if="mode === 'Table' && new Set(rows.flatMap(Object.keys)).size > 20">
      Showing first 20 columns; use Tree or Raw for all fields.
    </p>
    <table v-if="parsed && mode === 'Table' && rows.length">
      <thead>
        <tr>
          <th v-for="key in columns" :key="key" scope="col">{{ key }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, i) in rows" :key="i">
          <td v-for="key in columns" :key="key">{{ stringify(row[key]) }}</td>
        </tr>
      </tbody>
    </table>
    <template v-else-if="parsed && mode === 'Tree' && entries.length && (depth ?? 0) < 6"
      ><div class="scalar-row column-headings"><span>Key</span><span>Type</span><span>Value</span></div><template v-for="[key, value] in entries.slice(0, 100)" :key="key"><div v-if="value === null || typeof value !== 'object'" class="scalar-row"><span class="key">{{ key }}</span><small :class="'type-' + (value === null ? 'null' : typeof value)">{{ value === null ? "null" : typeof value }}</small><code class="scalar-value">{{ stringify(value) }}</code></div><details v-else>
        <summary
          @click.prevent="
            expanded.set(key, !expanded.get(key));
            ($event.currentTarget as HTMLElement).parentElement!.toggleAttribute(
              'open',
              !!expanded.get(key),
            );
          "
        >
          <span class="key">{{ key }}</span> <small :class="Array.isArray(value) ? 'type-array' : 'type-object'">{{ Array.isArray(value) ? "array" : "object" }}</small> <span class="expand-control">{{ expanded.get(key) ? "Hide" : "Expand" }} <span aria-hidden="true">{{ expanded.get(key) ? "▾" : "▸" }}</span></span>
        </summary>
        <JsonView v-if="expanded.get(key)" :text="stringify(value)" :depth="(depth ?? 0) + 1" />
      </details></template>
      <pre v-if="entries.length > 100">{{ text }}</pre>
    </template>
    <pre
      v-else
    ><template v-if="parsed && text.length <= 20000 && (depth ?? 0) < 6"><span v-for="(token,i) in jsonTokens(text)" :key="i" :class="token.type">{{ token.text }}</span></template><template v-else>{{ text }}</template></pre>
  </section>
</template>
<style scoped>
.json-view {
  min-width: 0;
  max-width: 100%;
  overflow: auto;
  max-height: 32rem;
  padding: 0.5rem;
  border: 1px solid var(--border);
  border-radius: 6px;
}
.json-view pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 0.4rem 0;
}
.scalar-row { display: grid; grid-template-columns: minmax(5rem, 1fr) 5rem minmax(0, 2fr); gap: 0; overflow-wrap: anywhere; }
.key { color: var(--syntax-string); }
.type-string { color: var(--syntax-string-2); }
.type-number { color: var(--info); }
.type-boolean { color: var(--syntax-boolean); }
.type-null { color: var(--faint-foreground); }
.type-object { color: var(--syntax-object); }
.type-array { color: var(--syntax-array); }
.scalar-value { color: var(--text-primary); }
.column-headings { font-weight: 600; }
summary { display: grid; grid-template-columns: minmax(5rem, 1fr) 5rem minmax(0, 2fr); gap: 0; }
summary { list-style: none; }
summary::-webkit-details-marker { display: none; }
.expand-control { display: flex; justify-content: flex-end; align-items: center; gap: .5rem; }
.scalar-row, summary { border-left: 1px solid var(--border); border-top: 1px solid var(--border); }
.scalar-row > *, summary > * { min-width: 0; padding: .4rem; border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); }
table { border-collapse: collapse; width: 100%; }
td, th { border: 1px solid var(--border); }
.literal {
  font-weight: 700;
}
td,
th {
  text-align: left;
  padding: 0.4rem;
  max-width: 24rem;
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  padding: 0;
}
.json-mode-switcher { display: flex; align-items: center; gap: 3px; margin-bottom: 6px; }
.json-mode-switcher > button { border: 0; border-radius: 5px; background: transparent; color: var(--foreground-soft); min-height: 28px; padding: 3px 8px; gap: 4px; font-size: 11px; font-weight: 400; }
.json-mode-switcher > button:hover { background: var(--hover); }
.json-mode-switcher > button[aria-checked="true"] { background: rgb(var(--accent-rgb) / .08); color: var(--accent); }
</style>
