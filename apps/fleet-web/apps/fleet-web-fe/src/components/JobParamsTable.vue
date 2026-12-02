<script setup lang="ts">
// The job run's parameters as a two-column table: one row per parameter, name then value. Inline
// cards truncate each value (nothing may expand the card); the details modal passes `truncate=false`
// and shows every value in full, prettified and horizontally scrollable.
import { computed } from "vue";
import type { JobRun } from "@sdk/jobs";
import { inlineParamText, JOB_PARAM_INLINE_LIMIT, prettyParamText } from "../client/jobParams";

const props = withDefaults(
  defineProps<{ run: JobRun; truncate?: boolean; limit?: number }>(),
  { truncate: true, limit: JOB_PARAM_INLINE_LIMIT },
);

const rows = computed(() =>
  Object.entries(props.run.input).map(([name, value]) => {
    const shown = props.truncate ? inlineParamText(value, props.limit) : { text: prettyParamText(value), truncated: false };
    return { name, ...shown };
  }),
);
</script>

<template>
  <table v-if="rows.length" class="job-params" data-job-params aria-label="Job parameters">
    <tbody>
      <tr v-for="row in rows" :key="row.name" class="job-param" data-job-param>
        <th scope="row" class="job-param-name">{{ row.name }}</th>
        <td
          class="job-param-value"
          :class="{ 'is-truncated': row.truncated, 'is-full': !truncate }"
        >{{ row.text }}</td>
      </tr>
    </tbody>
  </table>
</template>
