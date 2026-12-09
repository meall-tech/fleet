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
    <!-- issue-121 review: the dots always live in their own horizontal row. The lg
         variant stacks the *icon above the dots*, not the dots themselves — without
         this wrapper the dots are direct flex children and `flex-direction: column`
         stacks them vertically. `display: contents` in sm keeps them as direct
         items of the (row) .typing flex container, so nothing changes there. -->
    <span class="typing-dots"><i /><i /><i /></span>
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
.typing-dots {
  display: contents;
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
.typing--lg .typing-dots {
  display: flex;
  gap: 5px;
}
.typing--lg i {
  height: 8px;
  width: 8px;
}
.typing--lg .typing-icon {
  display: inline-flex;
  color: var(--accent);
}
/* issue-121: mobile density (compact dot gap/padding on narrow viewports).
   Lives here — not in the global mobile.css — so it has the same specificity
   (0,2,0) as the base rule above and wins purely by cascade order within this
   same scoped block, deterministically for every usage and size variant. */
@media (max-width: 760px) {
  .typing {
    gap: 2.5px;
    padding-block: 6px 6px;
  }
  .typing--lg .typing-dots {
    gap: 2.5px;
  }
}
</style>
