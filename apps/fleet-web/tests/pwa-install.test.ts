// #89 acceptance 6: install prompt state machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createInstallController, manualInstallSteps, type InstallState } from "../apps/fleet-web-fe/src/pwa/install";

function fakeWindow() {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  return {
    win: {
      navigator: { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/120" },
      document: {},
      addEventListener: (type: string, fn: (event: unknown) => void) =>
        (listeners.get(type) ?? listeners.set(type, []).get(type)!).push(fn),
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        const fns = listeners.get(type);
        const i = fns?.indexOf(fn) ?? -1;
        if (i >= 0) fns?.splice(i, 1);
      },
    },
    fire: (type: string, event: unknown) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
    count: (type: string) => (listeners.get(type) ?? []).length,
  };
}

function promptEvent(outcome: "accepted" | "dismissed") {
  return {
    preventDefault: () => {},
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome }),
  };
}

test("no event and not installed → hidden affordance; event captured → visible", () => {
  const states: InstallState[] = [];
  const controller = createInstallController((s) => states.push(s));
  const { win, fire } = fakeWindow();
  controller.connect(win as unknown as Window);
  const initial = controller.state();
  assert.equal(initial.event, null);
  assert.equal(initial.installed, false);
  assert.equal(initial.manual, false);
  const event = promptEvent("accepted");
  fire("beforeinstallprompt", event);
  const current = controller.state();
  assert.equal(current.event, event, "affordance visible once the event is captured");
  assert.ok(states.some((s) => s.event === event));
});

test("appinstalled clears the prompt and marks installed", () => {
  const controller = createInstallController(() => {});
  const { win, fire } = fakeWindow();
  controller.connect(win as unknown as Window);
  fire("beforeinstallprompt", promptEvent("accepted"));
  assert.ok(controller.state().event);
  fire("appinstalled", {});
  const after = controller.state();
  assert.equal(after.event, null);
  assert.equal(after.installed, true);
});

test("prompt() invokes the captured event and reports the outcome", async () => {
  let prompted = false;
  const event = {
    preventDefault: () => {},
    prompt: async () => {
      prompted = true;
    },
    userChoice: Promise.resolve({ outcome: "accepted" as const }),
  };
  const controller = createInstallController(() => {});
  const { win, fire } = fakeWindow();
  controller.connect(win as unknown as Window);
  fire("beforeinstallprompt", event);
  const outcome = await controller.prompt();
  assert.ok(prompted);
  assert.equal(outcome, "accepted");
  assert.equal(controller.state().event, null, "prompt cleared after use");
  assert.equal(controller.state().installed, true);
});

test("prompt() without a captured event is unavailable; detach removes listeners", async () => {
  const controller = createInstallController(() => {});
  assert.equal(await controller.prompt(), "unavailable");
  const { win, fire, count } = fakeWindow();
  const detach = controller.connect(win as unknown as Window);
  assert.ok(count("beforeinstallprompt") > 0);
  detach();
  assert.equal(count("beforeinstallprompt"), 0);
  fire("beforeinstallprompt", promptEvent("accepted"));
  assert.equal(controller.state().event, null);
});

test("iOS Safari surfaces manual install guidance; steps are non-empty", () => {
  const states: InstallState[] = [];
  const controller = createInstallController((s) => states.push(s));
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  controller.connect({
    navigator: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604" },
    document: {},
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, [fn]),
    removeEventListener: () => {},
  } as unknown as Window);
  const last = states.at(-1) ?? controller.state();
  assert.equal(last.manual, true, "iOS gets the manual path");
  assert.equal(last.event, null, "iOS never offers the programmatic prompt");
  assert.ok(manualInstallSteps("iPhone").join(" ").includes("Add to Home Screen"));
  assert.ok(manualInstallSteps("Chrome").length >= 2);
});
