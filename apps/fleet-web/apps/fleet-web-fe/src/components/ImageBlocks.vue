<script setup lang="ts">
import { computed } from "vue";
import type { WireImage } from "@sdk/api";
import { wireImageUrl } from "../client/artifacts";
const props = defineProps<{ images?: WireImage[]; label: string }>();
const sources = computed(() => (props.images ?? []).map(wireImageUrl));
</script>

<template>
  <div v-if="sources.length" class="wire-images" :aria-label="label">
    <figure v-for="(src, index) in sources" :key="index">
      <img v-if="src" :src="src" :alt="`${label} ${index + 1}`" loading="lazy" decoding="async" />
      <figcaption v-else>Unsupported or oversized inline image {{ index + 1 }}.</figcaption>
    </figure>
  </div>
</template>
