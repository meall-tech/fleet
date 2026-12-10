<script setup lang="ts">
// Issue #121 operator design round 2: the splash-style boot overlay, simplified
// to the mark only — no text, no buttons. It is pixel-continuable from the
// installed PWA splash screen: the same background color the theme boot script
// / manifest paints (dark #101613, light per-theme), the same swarm-mark
// geometry as /icons/fleet-network.svg, rendered in its splash green.
//
// The one deliberate difference from the static splash: after mount the mark's
// color smoothly cross-fades from the splash gradient green into the running
// UI's theme accent (var(--accent)), so the handoff from "splash" to "app" is
// visible without any text. When `bootReady` fires (fresh data, cached
// fallback, or the offline shell taking over) the whole overlay fades out and
// then unmounts itself — no abrupt swap.
//
// Presentation only — boot(), selection and stream logic are unchanged.
import { computed, onMounted, ref, watch } from "vue";
import { appThemeColor } from "../design/appIcon";
import { bootReady } from "../client/store";

const emit = defineEmits<{ exited: [] }>();

/** Same color the PWA splash paints (THEME_COLORS via the boot script/manifest). */
const splashBackground = computed(() => appThemeColor.value);

/** Second tick: flip the cross-fade class once the splash-green paint exists. */
const accentFading = ref(false);
onMounted(() => {
  requestAnimationFrame(() => {
    accentFading.value = true;
  });
});

/** Fade the whole overlay out after bootReady, then tell App to unmount us. */
const leaving = ref(false);
watch(
  bootReady,
  (ready) => {
    if (!ready || leaving.value) return;
    leaving.value = true;
    setTimeout(() => emit("exited"), 480);
  },
  { immediate: true },
);
</script>

<template>
  <section class="boot-overlay" :class="{ fading: leaving }" role="status" :style="{ background: splashBackground }">
    <span class="boot-overlay-label">Loading the Fleet app</span>
    <svg class="boot-mark" viewBox="0 0 64 64" role="img" aria-hidden="true">
      <defs>
        <!-- Same gradient tokens as public/icons/fleet-network.svg (see
             tokens.css --splash-*), so first paint matches the PWA splash. -->
        <linearGradient id="boot-fleet-node" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stop-color="var(--splash-green-a)" />
          <stop offset="1" stop-color="var(--splash-green-b)" />
        </linearGradient>
      </defs>
      <!-- Splash-green base layer: the exact mark colors of /icons/fleet-network.svg -->
      <g class="mark-layer mark-green">
        <g stroke="url(#boot-fleet-node)" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.72">
          <path d="M20 42 L42 14" />
          <path d="M20 42 L54 34" />
          <path d="M20 42 L36 56" />
          <path d="M42 14 L54 34" />
          <path d="M54 34 L36 56" />
        </g>
        <g fill="var(--splash-ink)" stroke="url(#boot-fleet-node)" stroke-width="4.5">
          <circle cx="42" cy="14" r="6" />
          <circle cx="54" cy="34" r="6" />
          <circle cx="36" cy="56" r="6" />
        </g>
        <circle cx="20" cy="42" r="10" fill="url(#boot-fleet-node)" />
        <circle cx="20" cy="42" r="4" fill="var(--splash-ink)" />
      </g>
      <!-- Accent layer: same geometry, theme accent color, cross-fades in on top -->
      <g class="mark-layer mark-accent" :class="{ visible: accentFading }">
        <g stroke="var(--accent)" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.72">
          <path d="M20 42 L42 14" />
          <path d="M20 42 L54 34" />
          <path d="M20 42 L36 56" />
          <path d="M42 14 L54 34" />
          <path d="M54 34 L36 56" />
        </g>
        <g fill="var(--splash-ink)" stroke="var(--accent)" stroke-width="4.5">
          <circle cx="42" cy="14" r="6" />
          <circle cx="54" cy="34" r="6" />
          <circle cx="36" cy="56" r="6" />
        </g>
        <circle cx="20" cy="42" r="10" fill="var(--accent)" />
        <circle cx="20" cy="42" r="4" fill="var(--splash-ink)" />
      </g>
    </svg>
  </section>
</template>

<style scoped>
/* Full-screen: covers the topbar and the not-yet-meaningful workspace beneath
   it; above the offline banner (z 60) and the toast so nothing peeks through. */
.boot-overlay {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  place-items: center;
  opacity: 1;
  transition: opacity var(--duration-boot-fade) ease;
  pointer-events: all;
}
.boot-overlay.fading {
  opacity: 0;
}
.boot-overlay-label {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}
.boot-mark {
  width: clamp(96px, 18vmin, 176px);
  height: auto;
}
.mark-accent {
  opacity: 0;
  transition: opacity var(--duration-boot-color) ease;
}
.mark-accent.visible {
  opacity: 1;
}
</style>
