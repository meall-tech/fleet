<script setup lang="ts">
// Issue #121 operator design round: the splash-style full-screen boot overlay.
// The very first UI load sits under this instead of the "just installed, not
// configured" welcome screen, which is wrong during a wait. Same gradient hero
// language as the welcome/connection screens (`.welcome`), with the shared
// animated ellipsis above — icon, text, dots. Dismissal is the store's
// `bootReady` signal: fresh data arriving, cached data being shown, or the
// offline shell taking over (nothing at all is available). Presentation only —
// boot(), selection and stream logic are unchanged.
import { computed } from "vue";
import { Activity } from "@lucide/vue";
import TypingEllipsis from "../design/TypingEllipsis.vue";
import { bootOverlayCopy } from "../pwa/offline-banner";
import { appIconUrl } from "../design/appIcon";

const copy = computed(() => bootOverlayCopy());
</script>

<template>
  <section class="welcome boot-overlay" role="status" aria-live="polite" aria-label="Loading the Fleet app">
    <img class="welcome-symbol" :src="appIconUrl" alt="Fleet network of agents" />
    <span class="eyebrow">MEALL FLEET NETWORK</span>
    <h1 class="boot-title">{{ copy.title }}</h1>
    <p>{{ copy.body }}</p>
    <TypingEllipsis size="lg">
      <template #icon><Activity :size="30" /></template>
    </TypingEllipsis>
  </section>
</template>

<style scoped>
/* Full-screen: covers the topbar and the not-yet-meaningful workspace beneath
   it; above the offline banner (z 60) and the toast so nothing peeks through. */
.boot-overlay {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: var(--background);
  padding: 35px;
}
.boot-title {
  font-size: clamp(28px, 3.4vw, 44px);
  letter-spacing: -1.5px;
}
.boot-overlay p {
  margin-bottom: 6px;
}
</style>
