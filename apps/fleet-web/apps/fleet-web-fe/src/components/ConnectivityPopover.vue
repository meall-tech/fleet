<script setup lang="ts">
// Issue 121 operator design round: connectivity popover for the offline-but-
// cached-data state. When the hub is unreachable but the workspace can render
// from cached data, this popover — not a bare red error and not the offline
// shell — says what is happening: connection lost, reconnecting, showing the
// last saved snapshot, with a retry affordance. Presentation only; the stream
// keeps reconnecting on its own (unchanged logic).
import { computed } from "vue";
import { RefreshCw, WifiOff } from "@lucide/vue";
import TypingEllipsis from "../design/TypingEllipsis.vue";
import FleetButton from "../design/Button.vue";
import { connectivityPopoverCopy } from "../pwa/offline-banner";

const props = withDefaults(defineProps<{ retry?: () => void }>(), { retry: undefined });
const copy = computed(() => connectivityPopoverCopy());
function defaultRetry() {
  location.reload();
}
</script>

<template>
  <section class="connectivity-popover" role="status" aria-live="polite" aria-label="Connection status">
    <span class="connectivity-icon"><WifiOff :size="20" /></span>
    <div class="connectivity-copy">
      <strong>{{ copy.title }}</strong>
      <TypingEllipsis aria-hidden="true" />
      <small>{{ copy.note }}</small>
    </div>
    <FleetButton
      variant="secondary"
      class="connectivity-retry"
      aria-label="Retry the connection to the Fleet server"
      @click="retry ? retry() : defaultRetry()"
    >
      <RefreshCw :size="16" />Retry
    </FleetButton>
  </section>
</template>

<style scoped>
/* A calm, elevated card — deliberately not a red error: the hub is being
   retried automatically and the workspace keeps showing cached data. */
.connectivity-popover {
  position: fixed;
  top: 52px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 80;
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(560px, calc(100vw - 32px));
  padding: 12px 14px;
  border: 1px solid var(--accent);
  border-radius: 14px;
  background: var(--panel);
  box-shadow: var(--shadow-overlay);
}
.connectivity-icon {
  display: inline-flex;
  flex: none;
  color: var(--accent);
}
.connectivity-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.connectivity-copy strong {
  font-size: 14px;
  color: var(--foreground);
}
.connectivity-copy small {
  color: var(--muted-foreground);
  font-size: 12px;
}
.connectivity-retry {
  flex: none;
}
@media (max-width: 760px) {
  .connectivity-popover {
    top: auto;
    bottom: 16px;
    left: 16px;
    right: 16px;
    transform: none;
  }
}
</style>
