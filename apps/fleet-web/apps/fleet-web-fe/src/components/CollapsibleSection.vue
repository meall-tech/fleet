<script setup lang="ts">
import { computed, ref } from "vue";
import { readSectionChoice, saveSectionChoice } from "../client/section-choice";
const props = defineProps<{ id: string; title: string; defaultOpen: boolean }>();
const choice = ref(readSectionChoice(props.id));
const open = computed(() => choice.value ?? props.defaultOpen);
function toggle() {
  choice.value = !open.value;
  saveSectionChoice(props.id, choice.value);
}
</script>
<template>
  <section class="collapsible-section">
    <h2><button :aria-expanded="open" :aria-controls="`${id}-content`" @click="toggle">{{ title }} <span aria-hidden="true">{{ open ? '−' : '+' }}</span></button></h2>
    <div v-show="open" :id="`${id}-content`"><slot /></div>
  </section>
</template>
<style scoped>
h2 { display: flex; align-items: center; gap: .75rem; margin: 1.25rem 0; font-size: 1rem; }
h2::before, h2::after { content: ''; height: 1px; background: currentColor; opacity: .2; flex: 1; }
button { display: flex; align-items: center; gap: .6rem; color: inherit; background: none; border: 0; font: inherit; cursor: pointer; padding: .4rem; }
button:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
span { opacity: .6; }
</style>
