<script setup lang="ts">
// #121: the one shared animated-ellipsis primitive. Every screen that waits for
// data renders this instead of hand-rolled `<div class="typing">` markup, so the
// pulse timing, stagger delays and accent color come from the design tokens in
// one place. `sm` (default) renders the inline streaming dots; `lg` renders the
// large landing-screen composition with an optional icon above the dots.
withDefaults(defineProps<{ size?: "sm" | "lg" }>(), { size: "sm" });
</script>

<template>
  <div class="typing" :class="`typing--${size}`">
    <span v-if="$slots.icon" class="typing-icon"><slot name="icon" /></span>
    <i /><i /><i />
  </div>
</template>

<style scoped>
/* Moved from style.css (issue #121): same visual contract, token-driven.
   Dots are selected with nth-of-type so an optional icon slot before them
   cannot shift the stagger delays. */
.typing {
  display: flex;
  gap: 5px;
  padding: 12px 0;
}
.typing i {
  height: 5px;
  width: 5px;
  background: var(--accent);
  border-radius: 50%;
  animation: pulse var(--duration-pulse-fast) infinite;
}
.typing i:nth-of-type(2) {
  animation-delay: var(--duration-stagger);
}
.typing i:nth-of-type(3) {
  animation-delay: var(--duration-stagger-2);
}
.typing--lg {
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 16px 0;
}
.typing--lg i {
  height: 8px;
  width: 8px;
}
.typing--lg .typing-icon {
  display: inline-flex;
  color: var(--accent);
}
</style>
