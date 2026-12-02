/**
 * Install prompt state machine (#89 item 4), following meall pwa.js:
 * capture `beforeinstallprompt`, expose the affordance, clean up on
 * `appinstalled`. Browsers without the event (iOS Safari) get manual
 * instructions. Pure logic, unit-tested without a browser.
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export interface InstallState {
  /** The captured install event; truthy only while an install is offerable. */
  event: BeforeInstallPromptEvent | null;
  /** The app is already installed (display-mode or `appinstalled`). */
  installed: boolean;
  /** Whether the platform uses manual install steps (no prompt event). */
  manual: boolean;
}

export function initialInstallState(): InstallState {
  return {
    event: null,
    installed:
      typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches,
    manual: false,
  };
}

export interface InstallController {
  state(): InstallState;
  /** Attach listeners; returns a detach function. */
  connect(win: Window): () => void;
  /** Invoke the captured prompt. Resolves after the user chooses. */
  prompt(): Promise<"accepted" | "dismissed" | "unavailable">;
}

export function createInstallController(
  setState: (state: InstallState) => void,
): InstallController {
  let current: InstallState = initialInstallState();
  const update = (patch: Partial<InstallState>) => {
    current = { ...current, ...patch };
    setState(current);
  };

  const onPrompt = (raw: Event) => {
    const event = raw as BeforeInstallPromptEvent;
    event.preventDefault();
    update({ event, installed: false, manual: false });
  };
  const onInstalled = () => update({ event: null, installed: true });
  const onStandalone = (e: MediaQueryListEvent) => {
    if (e.matches) update({ installed: true, event: null });
  };

  return {
    state: () => current,
    connect(win: Window) {
      const mq =
        typeof win.matchMedia === "function" ? win.matchMedia("(display-mode: standalone)") : null;
      win.addEventListener("beforeinstallprompt", onPrompt);
      win.addEventListener("appinstalled", onInstalled);
      mq?.addEventListener("change", onStandalone);
      // iOS Safari never fires beforeinstallprompt; surface manual steps.
      const iOS = /iphone|ipad|ipod/i.test(win.navigator?.userAgent ?? "") ||
        (/Macintosh/.test(win.navigator?.userAgent ?? "") && "ontouchend" in win.document);
      if (iOS && !current.installed) update({ manual: true });
      return () => {
        win.removeEventListener("beforeinstallprompt", onPrompt);
        win.removeEventListener("appinstalled", onInstalled);
        mq?.removeEventListener("change", onStandalone);
      };
    },
    async prompt() {
      const event = current.event;
      if (!event) return "unavailable";
      update({ event: null });
      await event.prompt();
      const choice = await event.userChoice;
      if (choice.outcome === "accepted") update({ installed: true });
      return choice.outcome;
    },
  };
}

/** Short, platform-appropriate manual install guidance. */
export function manualInstallSteps(platform: string): string[] {
  if (/iphone|ipad|ipod/i.test(platform))
    return ["Open Fleet in Safari.", "Tap the Share button.", "Choose “Add to Home Screen”."];
  if (/firefox/i.test(platform))
    return ["Open the browser menu.", "Choose “Install Fleet” / “Add to Home screen”."];
  return ["Open the browser address-bar menu.", "Choose “Install Fleet”."];
}
