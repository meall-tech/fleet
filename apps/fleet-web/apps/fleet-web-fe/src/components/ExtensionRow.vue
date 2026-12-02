<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import type { HarnessExtensionInfo } from "@sdk/api";
defineProps<{ extension: HarnessExtensionInfo; disabled: boolean }>();
const emit = defineEmits<{ set: [patch: { name: string; enabled: boolean } | { prompt: string; enabled: boolean }] }>();
</script>

<template>
  <article class="ext-member" :class="{ on: extension.enabled }" :data-extension="extension.name">
    <div class="ext-head">
      <div class="ext-identity"><strong>{{ extension.title }}</strong><code>{{ extension.name }}</code></div>
      <FleetButton variant="secondary" class="switch" role="switch" :class="{ on: extension.enabled }" :aria-checked="extension.enabled" :aria-label="extension.title" :disabled="disabled" @click="emit('set', { name: extension.name, enabled: !extension.enabled })"><span /></FleetButton>
    </div>
    <p class="ext-description">{{ extension.description }}</p>
    <ul v-if="extension.prompts?.length" class="ext-prompts" :class="{ off: !extension.enabled }">
      <li v-for="prompt in extension.prompts" :key="prompt.id">
        <label><input type="checkbox" :checked="prompt.enabled" :disabled="disabled" @change="emit('set', { prompt: prompt.id, enabled: ($event.target as HTMLInputElement).checked })" /><code>{{ prompt.id }}</code></label>
        <span>{{ prompt.description }}</span>
        <details><summary>View prompt</summary><pre>{{ prompt.text }}</pre></details>
      </li>
    </ul>
  </article>
</template>
