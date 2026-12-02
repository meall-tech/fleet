<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, ref, watch } from "vue";
import type { ArtifactMetadata } from "@sdk/artifacts";
import { artifactText, artifactUrl, passivePresentation, type ArtifactContext } from "../client/artifacts";

const props = defineProps<{ artifact: ArtifactMetadata; context: ArtifactContext; text?: string }>();
const url = computed(() => artifactUrl(props.context, props.artifact.id));
const download = computed(() => artifactUrl(props.context, props.artifact.id, true));
const presentation = computed(() => passivePresentation(props.artifact));
const activeSource = computed(() => /(?:html|svg|xml)/i.test(props.artifact.mimeType) || /\.(?:html?|svg|xhtml)$/i.test(props.artifact.name));
const source = computed(() => presentation.value === "text");
const preview = ref("");
const truncated = ref(false);
const loading = ref(false);
const error = ref("");
const showPdf = ref(false);
const showSandbox = ref(false);
const retry = ref(0);
const sandboxDocument = computed(() => '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'unsafe-inline\'; img-src data:; form-action \'none\'; base-uri \'none\'"><meta name="referrer" content="no-referrer">' + preview.value);
watch(() => [url.value, source.value, retry.value] as const, async ([contentUrl, isSource], _old, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  preview.value = "";
  error.value = "";
  truncated.value = false;
  showPdf.value = false;
  showSandbox.value = false;
  loading.value = isSource;
  if (!isSource) return;
  try {
    const result = await artifactText(contentUrl, controller.signal);
    if (controller.signal.aborted) return;
    preview.value = result.text;
    truncated.value = result.truncated;
  } catch (e) {
    if (!controller.signal.aborted) error.value = (e as Error).message;
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}, { immediate: true });
</script>

<template>
  <section class="artifact-card" :data-artifact-id="artifact.id" :aria-label="`Artifact: ${artifact.name}`">
    <header class="artifact-heading"><strong>{{ artifact.name }}</strong><span>{{ artifact.mimeType }} · {{ artifact.size.toLocaleString() }} bytes</span></header>
    <p v-if="text" class="artifact-caption">{{ text }}</p>
    <template v-if="!activeSource">
      <a v-if="presentation === 'image'" :href="url" target="_blank" rel="noopener noreferrer" :aria-label="`Open image ${artifact.name}`"><img :src="url" :alt="text || artifact.name" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="error = 'Image unavailable. Try opening or downloading the file.'" /></a>
      <video v-else-if="presentation === 'video'" :src="url" controls preload="metadata" playsinline :aria-label="artifact.name" @error="error = 'Video preview unavailable; the complete file is available below.'" />
      <audio v-else-if="presentation === 'audio'" :src="url" controls preload="metadata" :aria-label="artifact.name" @error="error = 'Audio preview unavailable; the complete file is available below.'" />
      <template v-else-if="presentation === 'pdf'">
        <FleetButton variant="secondary" class="" :aria-expanded="showPdf" @click="showPdf = !showPdf">{{ showPdf ? 'Hide PDF viewer' : 'Show PDF viewer' }}</FleetButton>
        <iframe v-if="showPdf" class="artifact-pdf" :src="url" :title="`PDF viewer: ${artifact.name}`" referrerpolicy="no-referrer" />
        <p class="hint">Native browser PDF viewer, isolated from Fleet. If unavailable in this browser, use Open or Download.</p>
      </template>
    </template>
    <template v-if="source">
      <p v-if="loading" role="status">Loading bounded source preview…</p>
      <pre v-else-if="!error" class="artifact-source" tabindex="0" :aria-label="`Source preview: ${artifact.name}`">{{ preview }}</pre>
      <p v-if="truncated" class="hint">Preview limited to 128 KiB. Download for the complete file.</p>
      <template v-if="activeSource && !loading && !error">
        <p class="hint">Active content is shown as source. Optional preview has an opaque origin, no scripts, forms, external resources, or Fleet access.</p>
        <FleetButton variant="secondary" class="" :aria-expanded="showSandbox" @click="showSandbox = !showSandbox">{{ showSandbox ? 'Hide isolated preview' : 'Show isolated preview' }}</FleetButton>
        <iframe v-if="showSandbox" class="artifact-sandbox" sandbox="" :srcdoc="sandboxDocument" :title="`Isolated source preview: ${artifact.name}`" referrerpolicy="no-referrer" />
      </template>
    </template>
    <p v-if="error" class="message-error" role="alert">{{ error }} <FleetButton variant="secondary" v-if="source" class="" @click="retry++">Retry preview</FleetButton></p>
    <footer class="artifact-actions">
      <a v-if="!activeSource" :href="url" target="_blank" rel="noopener noreferrer" :aria-label="`Open ${artifact.name}`">Open</a>
      <a :href="download" :download="artifact.name" :aria-label="`Download ${artifact.name}`">Download</a>
      <details><summary>File details</summary><dl><dt>SHA-256</dt><dd><code>{{ artifact.sha256 }}</code></dd><dt>Published</dt><dd>{{ new Date(artifact.createdAt).toLocaleString() }}</dd></dl></details>
    </footer>
  </section>
</template>
