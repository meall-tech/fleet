// #89 acceptance 9 (client substrate): notification permission flow.
import { test } from "node:test";
import assert from "node:assert/strict";
const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
function stubNavigator(serviceWorker: unknown) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { ...globalThis.navigator, serviceWorker },
  });
}
function restoreNavigator() {
  if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
}

import {
  notificationPermission,
  notificationsSupported,
  requestNotificationAccess,
  showLocalNotification,
} from "../apps/fleet-web-fe/src/pwa/notifications";

test("missing Notification / serviceWorker APIs degrade to unsupported", async () => {
  const hadNotification = "Notification" in globalThis;
  const hadSW = "serviceWorker" in globalThis;
  const saved = { notification: (globalThis as { Notification?: unknown }).Notification, sw: (globalThis as { serviceWorker?: unknown }).serviceWorker };
  delete (globalThis as { Notification?: unknown }).Notification;
  delete (globalThis as { serviceWorker?: unknown }).serviceWorker;
  try {
    assert.equal(notificationsSupported(), false);
    assert.equal(notificationPermission(), "unsupported");
    assert.equal(await requestNotificationAccess(), "unsupported");
    assert.equal(await showLocalNotification("t", "b"), false);
  } finally {
    if (hadNotification) (globalThis as { Notification?: unknown }).Notification = saved.notification;
    if (hadSW) (globalThis as { serviceWorker?: unknown }).serviceWorker = saved.sw;
  }
});

test("denied permission short-circuits and never registers a worker", async () => {
  const requested: string[] = [];
  (globalThis as { Notification?: unknown }).Notification = {
    permission: "denied",
    requestPermission: async () => (requested.push("ask"), "denied"),
  };
  stubNavigator({ ready: new Promise(() => {}) });
  try {
    assert.equal(await requestNotificationAccess(), "denied");
    assert.deepEqual(requested, ["ask"]);
    assert.equal(await showLocalNotification("t", "b"), false);
  } finally {
    delete (globalThis as { Notification?: unknown }).Notification;
    restoreNavigator();
  }
});

test("granted permission confirms the SW registration is ready", async () => {
  const shown: { title: string; body: string }[] = [];
  const notification = {
    permission: "default",
    requestPermission: async () => {
      notification.permission = "granted";
      return "granted";
    },
  };
  (globalThis as { Notification?: unknown }).Notification = notification;
  stubNavigator({
    ready: Promise.resolve({
      showNotification: (title: string, options: { body: string }) => {
        shown.push({ title, body: options.body });
      },
    }),
  });
  try {
    assert.equal(await requestNotificationAccess(), "granted");
    assert.equal(await showLocalNotification("Run finished", "3 tools"), true);
    assert.equal(shown.length, 1);
  } finally {
    delete (globalThis as { Notification?: unknown }).Notification;
    restoreNavigator();
  }
});

test("a thrown requestPermission never rejects the flow", async () => {
  (globalThis as { Notification?: unknown }).Notification = {
    requestPermission: () => {
      throw Error("boom");
    },
  };
  try {
    assert.equal(await requestNotificationAccess(), "unsupported");
  } finally {
    delete (globalThis as { Notification?: unknown }).Notification;
  }
});
