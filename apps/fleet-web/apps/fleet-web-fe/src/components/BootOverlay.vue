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
// visible without any text.
//
// Issue #129 polish:
// - The overlay ALWAYS opens on the manifest splash canvas (SPLASH_BACKGROUND,
//   #101613) — the installed splash paints the manifest background_color
//   regardless of the resolved theme. Under a light resolved theme the canvas
//   then cross-fades to the theme color on the same --duration-boot-color
//   beat as the mark's green→accent fade, so the whole screen moves as one.
// - The overlay stays fully visible for at least ~1s from first paint before
//   the fade-out starts, even when bootReady fires within the first frame.
// - The mark's width mirrors the platform splash icon's proportional scale
//   (see .boot-mark below and the splash scale note in tokens.css).
//
// When `bootReady` fires (fresh data, cached fallback, or the offline shell
// taking over) the whole overlay fades out and then unmounts itself — no
// abrupt swap.
//
// Presentation only — boot(), selection and stream logic are unchanged.
import { computed, onMounted, ref, watch } from "vue";
import { SPLASH_BACKGROUND, appResolvedLight, appThemeColor } from "../design/appIcon";
import { BOOT_FADE_UNMOUNT_MS, MIN_VISIBLE_MS } from "../design/bootTimings";
import { bootReady } from "../client/store";

const emit = defineEmits<{ exited: [] }>();

/** Dark-first canvas: opens exactly like the installed PWA splash (#101613).
 * Only a light resolved theme cross-fades it to the theme color afterwards;
 * a dark theme stays on the splash canvas with no transition at all. */
const splashBackground = computed(() =>
  themeCanvasOpen.value && appResolvedLight.value ? appThemeColor.value : SPLASH_BACKGROUND,
);

/** First paint / theme-open tick: once the splash-dark paint exists, fade in
 * the mark's accent and (under a light theme) the light canvas. */
const accentFading = ref(false);
/** True after the first post-mount frame — gates the canvas cross-fade. */
const themeCanvasOpen = ref(false);
/** Timestamp of the first painted frame (ms, performance.now clock). */
let firstPaintAt = 0;
onMounted(() => {
  requestAnimationFrame(() => {
    firstPaintAt = performance.now();
    accentFading.value = true;
    themeCanvasOpen.value = true;
  });
});

/** Fade the whole overlay out after bootReady — but never sooner than the
 * minimum-visibility beat from first paint (#129) — then tell App to unmount
 * us after exactly the fade duration (the token-mirrored unmount delay). */
const leaving = ref(false);
function scheduleFadeOut() {
  if (leaving.value) return;
  const visibleFor = firstPaintAt ? performance.now() - firstPaintAt : 0;
  const wait = Math.max(0, MIN_VISIBLE_MS - visibleFor);
  setTimeout(() => {
    leaving.value = true;
    setTimeout(() => emit("exited"), BOOT_FADE_UNMOUNT_MS);
  }, wait);
}
watch(
  bootReady,
  (ready) => {
    if (!ready) return;
    scheduleFadeOut();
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
  transition:
    opacity var(--duration-boot-fade) ease,
    background-color var(--duration-boot-color) ease;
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
/* Splash mark scale (#129): Chrome's installed-PWA splash screen renders the
   manifest 512 icon at ~192 CSS px on a ~360 CSS px minimum viewport
   dimension (Chromium's splash icon sizing), i.e. ~53% of the viewport's
   minimum side. Expressed as one fixed proportional width (53vmin) so the
   overlay mark matches the splash mark 1:1 at any viewport — the constant is
   documented next to the --splash-* tokens in src/design/tokens.css. */
.boot-mark {
  width: 53vmin;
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
