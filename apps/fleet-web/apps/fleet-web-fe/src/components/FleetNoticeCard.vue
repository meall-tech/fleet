<script setup lang="ts">
import { BellRing } from "@lucide/vue";
import type { FleetNotice } from "../client/toolOutput";

defineProps<{ notice: FleetNotice }>();
</script>
<template>
  <section class="fleet-notice-card" :data-notice-kind="notice.kind">
    <div class="fleet-notice-head">
      <BellRing :size="16" aria-hidden="true" />
      <strong>Fleet notice</strong>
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
.fleet-notice-head {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--info);
}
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
