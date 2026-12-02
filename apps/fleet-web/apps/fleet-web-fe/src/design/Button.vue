<script setup lang="ts">
/**
 * Shared Fleet Button primitive (#70 item 2, chatcn-pattern).
 *
 * The one button element in the app: every template renders this component.
 * Variants: primary / secondary / ghost / icon / danger. Sizes: sm / md.
 * `iconOnly` renders a square icon button; `loading` disables the control and
 * shows an inline spinner. Class passthrough keeps layout classes working.
 */
import { computed, ref } from "vue";

const props = withDefaults(
  defineProps<{
    variant?: "primary" | "secondary" | "ghost" | "icon" | "danger";
    size?: "sm" | "md";
    iconOnly?: boolean;
    loading?: boolean;
    disabled?: boolean;
    type?: "button" | "submit" | "reset";
  }>(),
  { variant: "secondary", size: "md", type: "button" },
);

const classes = computed(() => [
  "fleet-btn",
  `fleet-btn--${props.variant}`,
  `fleet-btn--${props.size}`,
  {
    "fleet-btn--icon-only": props.iconOnly,
    "fleet-btn--loading": props.loading,
  },
]);

/* Template refs on <FleetButton> resolve to this instance; forward the DOM
   controls callers rely on (focus for keyboard navigation flows, etc.). */
const hostEl = ref<HTMLButtonElement>();
defineExpose({
  focus: (options?: FocusOptions) => hostEl.value?.focus(options),
  blur: () => hostEl.value?.blur(),
  el: hostEl,
});
</script>

<template>
  <button ref="hostEl" :type="type" :class="classes" :disabled="disabled || loading || undefined" v-bind="$attrs">
    <span v-if="loading" class="fleet-btn__spinner" aria-hidden="true" />
    <slot />
  </button>
</template>

<style>
/* Token-based button language, shared by every control in the app (#70). */
.fleet-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px solid transparent;
  border-radius: 7px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  background: none;
  padding: 0;
  transition:
    background var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard),
    transform var(--duration-fast) var(--ease-standard);
}
.fleet-btn:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--ring-offset);
}
.fleet-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

/* Sizes (density tokens) */
.fleet-btn--md {
  min-height: var(--control-height);
  padding: 8px 14px;
  font-size: 16px;
}
.fleet-btn--sm {
  min-height: var(--control-height-sm);
  padding: 5px 10px;
  font-size: 14px;
  border-radius: 6px;
}

/* Variants */
.fleet-btn--primary {
  background: var(--accent);
  color: var(--on-accent);
  border-color: var(--accent);
  box-shadow: var(--shadow-1);
}
.fleet-btn--primary:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
  box-shadow: var(--shadow-2);
}
.fleet-btn--primary:active:not(:disabled) {
  transform: translateY(1px);
  box-shadow: var(--shadow-1);
}

.fleet-btn--secondary {
  background: var(--elevated);
  color: var(--foreground);
  border-color: var(--line);
}
.fleet-btn--secondary:hover:not(:disabled) {
  border-color: rgb(var(--accent-rgb) / 0.55);
  color: var(--accent);
}

.fleet-btn--ghost {
  background: none;
  color: var(--accent);
  padding-left: 0;
  padding-right: 0;
  min-height: unset;
  min-width: unset;
}
.fleet-btn--ghost:hover:not(:disabled) {
  color: var(--foreground);
}

.fleet-btn--icon,
.fleet-btn--icon-only {
  width: 29px;
  height: 29px;
  min-height: unset;
  min-width: unset;
  padding: 4px;
  color: var(--muted);
  border-radius: 5px;
  gap: 0;
}
.fleet-btn--icon:hover:not(:disabled),
.fleet-btn--icon-only:hover:not(:disabled) {
  background: rgb(var(--border-rgb) / 0.05);
  color: var(--foreground);
}

.fleet-btn--danger {
  background: var(--danger-deep);
  color: var(--on-accent);
  border-color: var(--danger-deep);
}
.fleet-btn--danger:hover:not(:disabled) {
  background: var(--danger);
  border-color: var(--danger);
}

/* Loading spinner */
.fleet-btn__spinner {
  width: 14px;
  height: 14px;
  border-radius: 100%;
  border: 2px solid rgb(var(--border-rgb) / 0.4);
  border-top-color: currentColor;
  animation: fleet-btn-spin 0.7s linear infinite;
  flex-shrink: 0;
}
@keyframes fleet-btn-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
