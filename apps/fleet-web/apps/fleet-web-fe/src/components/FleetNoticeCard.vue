<script setup lang="ts">
import { computed } from "vue";
import { BellRing } from "@lucide/vue";
import { noticeLevel, type FleetNotice } from "../client/toolOutput";

const props = defineProps<{ notice: FleetNotice }>();

// Card color reflects the job run status: completed green, failed/aborted red,
// running/waiting amber, anything else the info fallback.
const level = computed(() => noticeLevel(props.notice.status));
</script>
<template>
  <section
    class="fleet-notice-card"
    :class="`fleet-notice-${level}`"
    :data-notice-kind="notice.kind"
    :data-notice-status="notice.status"
  >
    <div class="fleet-notice-head">
      <BellRing :size="16" aria-hidden="true" />
      <strong>Notice</strong>
      <span class="fleet-notice-kind">{{ notice.kind }}</span>
    </div>
    <table class="fleet-notice-fields">
      <tbody>
        <tr v-for="[key, value] in notice.fields" :key="key">
          <th scope="row">{{ key }}</th>
          <td>{{ value }}</td>
        </tr>
      </tbody>
    </table>
    <details v-if="notice.boilerplate" class="fleet-notice-raw">
      <summary>Harness boilerplate</summary>
      <pre>{{ notice.boilerplate }}</pre>
    </details>
  </section>
</template>
<style scoped>
.fleet-notice-card {
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--border);
  border-left: 3px solid var(--info);
  border-radius: 6px;
  padding: 0.5rem 0.7rem;
  margin: 0.3rem 0;
  background: color-mix(in srgb, var(--info) 6%, transparent);
}
.fleet-notice-card.fleet-notice-ok {
  border-left-color: var(--success-dot);
  background: color-mix(in srgb, var(--success-dot) 6%, transparent);
}
.fleet-notice-card.fleet-notice-err {
  border-left-color: var(--danger-muted);
  background: color-mix(in srgb, var(--danger-muted) 6%, transparent);
}
.fleet-notice-card.fleet-notice-warn {
  border-left-color: var(--warn-strong);
  background: color-mix(in srgb, var(--warn-strong) 6%, transparent);
}
.fleet-notice-head {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--info);
}
.fleet-notice-ok .fleet-notice-head { color: var(--success-dot); }
.fleet-notice-err .fleet-notice-head { color: var(--danger-muted); }
.fleet-notice-warn .fleet-notice-head { color: var(--warn-strong); }
.fleet-notice-head strong {
  color: var(--text-primary);
}
.fleet-notice-kind {
  font-size: 0.8rem;
  padding: 0.05rem 0.45rem;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--faint-foreground);
}
.fleet-notice-fields {
  border-collapse: collapse;
  margin: 0.4rem 0 0;
  font-size: 0.9rem;
}
.fleet-notice-fields th,
.fleet-notice-fields td {
  text-align: left;
  padding: 0.15rem 0.7rem 0.15rem 0;
  overflow-wrap: anywhere;
}
.fleet-notice-fields th {
  color: var(--faint-foreground);
  font-weight: 600;
}
.fleet-notice-raw summary {
  cursor: pointer;
  color: var(--faint-foreground);
  font-size: 0.8rem;
}
.fleet-notice-raw pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 0.3rem 0 0;
}
</style>
