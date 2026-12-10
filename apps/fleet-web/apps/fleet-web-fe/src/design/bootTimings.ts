/**
 * Boot overlay timings (#129), kept in lockstep with the design tokens.
 *
 * `BOOT_FADE_UNMOUNT_MS` mirrors `--duration-boot-fade` in `tokens.css`
 * (the whole-overlay fade-out duration); the test suite cross-checks the
 * two so they cannot drift apart. Never change one without the other.
 */
export const BOOT_FADE_UNMOUNT_MS = 420;

/** Minimum on-screen time for the boot overlay, measured from first paint,
 * before the fade-out may start (#129): a deliberate ~1s opening beat even
 * when `bootReady` fires within the first few hundred ms. */
export const MIN_VISIBLE_MS = 1000;
