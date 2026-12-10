<script setup lang="ts">
/**
 * Fleet icon chooser (issue 127): an accessible grid of machine icon descriptors.
 *
 * Radio-group semantics with roving tabindex and arrow-key navigation, a
 * search filter for the growing catalog, per-option accessible labels and
 * theme-token styling. v-model is the descriptor string ("" = automatic).
 */
import { computed, ref, watch } from "vue";

// Root element ref: focus navigation must be scoped to this chooser instance.
// The management dialog keeps several choosers mounted at once (v-show), so a
// global querySelector could move focus into a hidden chooser's options.
const root = ref<HTMLElement | null>(null);
import { deviceIconLabel } from "@sdk/icons";
import { CHOOSER_ICONS } from "./deviceIcons";
import DeviceIcon from "../components/DeviceIcon.vue";

const props = withDefaults(defineProps<{ modelValue?: string; disabled?: boolean }>(), {
  modelValue: "",
  disabled: false,
});
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const query = ref("");
const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return CHOOSER_ICONS;
  return CHOOSER_ICONS.filter(
    (icon) =>
      icon.name.includes(needle) ||
      icon.label.toLowerCase().includes(needle) ||
      icon.description.toLowerCase().includes(needle),
  );
});

const selected = computed(() => (props.modelValue || "automatic"));
/** "automatic" participates in the radio group; null means no stored descriptor. */
const checked = (name: string | null) => (name ?? "automatic") === selected.value;
const choose = (name: string | null) => {
  if (props.disabled) return;
  emit("update:modelValue", name ?? "");
};

// Roving tabindex: focus follows selection; arrow keys move through options.
const active = ref<string | null>(null);
watch(
  () => props.modelValue,
  () => (active.value = selected.value || "automatic"),
  { immediate: true },
);
const options = computed(() => [null, ...filtered.value.map((icon) => icon.name)]);
const currentIndex = () => {
  const wanted = active.value ?? "automatic";
  const index = options.value.findIndex((name) => (name ?? "automatic") === wanted);
  return index < 0 ? 0 : index;
};
const move = (event: KeyboardEvent) => {
  if (props.disabled) return;
  const list = options.value;
  if (!list.length) return;
  const current = currentIndex();
  let next: number;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (current + 1) % list.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (current - 1 + list.length) % list.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = list.length - 1;
  else return;
  event.preventDefault();
  active.value = list[next] ?? "automatic";
  choose(list[next]);
  // Move focus to the new selection (requires a real DOM).
  if (typeof requestAnimationFrame === "function" && typeof document !== "undefined")
    requestAnimationFrame(() => {
      root.value?.querySelector<HTMLElement>(`[data-icon-option="${active.value}"]`)?.focus();
    });
};
const onKey = (event: KeyboardEvent) => {
  if (["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) move(event);
};
const tabIndex = (name: string | null) => ((active.value ?? "automatic") === (name ?? "automatic") ? 0 : -1);
</script>

<template>
  <div ref="root" class="fleet-icon-chooser">
    <input
      class="fleet-icon-chooser-search fleet-input"
      type="search"
      placeholder="Search icons"
      aria-label="Search device icons"
      :value="query"
      @input="query = ($event.target as HTMLInputElement).value"
      :disabled="disabled"
    />
    <div class="fleet-icon-chooser-grid" role="radiogroup" aria-label="Device icon" @keydown="onKey">
      <button
        type="button"
        class="fleet-icon-option"
        data-icon-option="automatic"
        role="radio"
        aria-label="Automatic"
        :aria-checked="checked(null)"
        :tabindex="tabIndex(null)"
        :class="{ selected: checked(null) }"
        :disabled="disabled"
        @click="choose(null)"
        @focusin="active = 'automatic'"
      >
        <DeviceIcon :size="20" />
        <span class="fleet-icon-option-label">Automatic</span>
      </button>
      <button
        v-for="icon in filtered"
        :key="icon.name"
        type="button"
        class="fleet-icon-option"
        :data-icon-option="icon.name"
        role="radio"
        :aria-checked="checked(icon.name)"
        :tabindex="tabIndex(icon.name)"
        :class="{ selected: checked(icon.name) }"
        :disabled="disabled"
        :title="`${icon.label} — ${icon.description}`"
        :aria-label="`${icon.label} (${icon.description})`"
        @click="choose(icon.name)"
        @focusin="active = icon.name"
      >
        <DeviceIcon :icon="icon.name" :size="20" />
        <span class="fleet-icon-option-label">{{ deviceIconLabel(icon.name) }}</span>
      </button>
      <p v-if="!filtered.length" class="fleet-icon-chooser-empty" role="status">
        No icons match “{{ query }}”.
      </p>
    </div>
  </div>
</template>

<style>
.fleet-icon-chooser {
  display: grid;
  gap: var(--space-2, 8px);
}
.fleet-icon-chooser-search {
  width: 100%;
}
.fleet-icon-chooser-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
  gap: var(--space-1, 4px);
  max-height: 220px;
  overflow-y: auto;
  padding: var(--space-1, 4px);
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--elevated);
}
.fleet-icon-option {
  display: grid;
  gap: 2px;
  justify-items: center;
  padding: 6px 2px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: none;
  color: var(--foreground);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  transition: background-color var(--duration-fast, 120ms) var(--ease-standard, ease),
    border-color var(--duration-fast, 120ms) var(--ease-standard, ease);
}
.fleet-icon-option:hover {
  background: var(--hover, rgb(var(--accent-rgb) / 0.08));
}
.fleet-icon-option:focus-visible {
  outline: none;
  border-color: rgb(var(--accent-rgb) / 0.7);
  box-shadow: var(--ring-soft);
}
.fleet-icon-option.selected {
  border-color: rgb(var(--accent-rgb) / 0.7);
  background: rgb(var(--accent-rgb) / 0.12);
}
.fleet-icon-option:disabled {
  opacity: 0.5;
  cursor: default;
}
.fleet-icon-option-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fleet-icon-chooser-empty {
  grid-column: 1 / -1;
  margin: 4px;
  color: var(--muted, var(--foreground));
  font-size: 12px;
}
</style>
