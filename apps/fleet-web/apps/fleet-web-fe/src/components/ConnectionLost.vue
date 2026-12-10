<script setup lang="ts">
// issue-121 review: full-screen "cannot reach the hub/server" state. It replaces
// the whole workspace (tree, chat, welcome) while `streamState === 'offline'`:
// every empty-state affordance on those screens needs server data, so none of
// them makes sense here. Presentation only — it reuses the initial-screen
// gradient hero (`.welcome`) and the shared retry language; the stream itself
// keeps reconnecting on its own (unchanged logic).
import { computed } from "vue";
import { RefreshCw, WifiOff } from "@lucide/vue";
import FleetButton from "../design/Button.vue";
import TypingEllipsis from "../design/TypingEllipsis.vue";
import { connectionLostCopy } from "../pwa/offline-banner";

const props = withDefaults(
  defineProps<{ installed?: boolean; retry?: () => void }>(),
  { installed: false, retry: undefined },
);
const copy = computed(() => connectionLostCopy(props.installed));
function defaultRetry() {
  location.reload();
}
</script>

<template>
  <section class="welcome connection-lost" role="alert" aria-live="assertive">
    <span class="connection-lost-icon"><WifiOff :size="64" /></span>
    <span class="eyebrow">MEALL FLEET NETWORK</span>
    <h1>{{ copy.title }}</h1>
    <p>{{ copy.body }}</p>
    <TypingEllipsis size="lg" />
    <FleetButton
      variant="primary"
      class="connection-retry"
      aria-label="Retry the connection to the Fleet server"
      @click="retry ? retry() : defaultRetry()"
    >
      <RefreshCw :size="18" />Retry connection
    </FleetButton>
  </section>
</template>

<style scoped>
/* Same radial-gradient hero language as the initial welcome screen. */
.connection-lost-icon {
  display: inline-flex;
  color: var(--accent);
  margin-bottom: 26px;
}
.connection-lost p {
  max-width: 480px;
}
.connection-lost .typing--lg {
  margin-bottom: 26px;
}
</style>
