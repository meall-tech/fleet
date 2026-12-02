/**
 * Screen wake lock (#89 item 8), ported from meall screen-wake-lock.js:
 * a generation-guarded wrapper so a late stop() can never leave the screen
 * awake, visibility re-acquire, and safe no-op when the API is missing.
 * Acquired only while the focused conversation is actively streaming;
 * released when idle (no explicit toggle).
 */
export type WakeLockSentinelLike = {
  release: () => Promise<void> | void;
  addEventListener: (type: "release", fn: () => void, options?: { once?: boolean }) => void;
};

export interface WakeLockNavigator {
  wakeLock?: {
    request(type: "screen"): Promise<WakeLockSentinelLike>;
  };
}

export class ScreenWakeLock {
  active = false;
  pending = false;
  sentinel: WakeLockSentinelLike | null = null;
  generation = 0;

  constructor(
    private nav: WakeLockNavigator = navigator as WakeLockNavigator,
    private doc: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener"> =
      typeof document === "undefined"
        ? { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} }
        : document,
    private win: Pick<Window, "addEventListener" | "removeEventListener"> =
      typeof window === "undefined"
        ? { addEventListener: () => {}, removeEventListener: () => {} }
        : window,
  ) {
    this.onVisibility = () => {
      if (this.doc.visibilityState === "visible") void this.acquire();
    };
    this.onPageHide = () => this.stop();
  }

  private onVisibility: () => void;
  private onPageHide: () => void;

  start(): void {
    if (this.active) return;
    this.active = true;
    this.doc.addEventListener("visibilitychange", this.onVisibility);
    this.win.addEventListener("pagehide", this.onPageHide);
    void this.acquire();
  }

  async acquire(): Promise<void> {
    if (
      !this.active ||
      this.pending ||
      this.sentinel ||
      this.doc.visibilityState !== "visible" ||
      !this.nav.wakeLock
    )
      return;
    this.pending = true;
    const generation = this.generation;
    try {
      const sentinel = await this.nav.wakeLock.request("screen");
      if (
        !this.active ||
        generation !== this.generation ||
        this.doc.visibilityState !== "visible"
      ) {
        await sentinel.release();
        return;
      }
      this.sentinel = sentinel;
      sentinel.addEventListener(
        "release",
        () => {
          if (this.sentinel === sentinel) this.sentinel = null;
        },
        { once: true },
      );
    } catch {
      // Low battery, platform policy, or unsupported contexts are fine: idle means dark.
    } finally {
      this.pending = false;
      if (this.active && generation !== this.generation) await this.acquire();
    }
  }

  stop(): void {
    this.active = false;
    this.generation++;
    this.doc.removeEventListener("visibilitychange", this.onVisibility);
    this.win.removeEventListener("pagehide", this.onPageHide);
    const sentinel = this.sentinel;
    this.sentinel = null;
    try {
      void Promise.resolve(sentinel?.release()).catch(() => {});
    } catch {
      /* already released */
    }
  }
}
