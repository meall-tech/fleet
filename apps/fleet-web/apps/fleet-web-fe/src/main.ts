import { createApp } from "vue";
import App from "./App.vue";
import { initTheme } from "./design/theme";
import { initAppIcon } from "./design/appIcon";
import "./design/tokens.css";
import "./style.css";
import "./network.css";
import "./jobs.css";
import "./extensions.css";
import "./dock.css";

initTheme();
initAppIcon();
createApp(App).mount("#app");

// #124: keep the pinned shell sized to the *visual* viewport so a soft
// keyboard that overlays (iOS standalone) or resizes (Android) cannot push
// the composer out of view. Sets --app-vh, consumed by the mobile .shell
// rule in style.css; no effect on desktop where the fallback units apply.
const vv = "visualViewport" in window ? window.visualViewport : null;
if (vv) {
  const setAppVh = () => {
    document.documentElement.style.setProperty("--app-vh", `${vv.height}px`);
  };
  setAppVh();
  vv.addEventListener("resize", setAppVh);
  vv.addEventListener("scroll", setAppVh);
}

import "./mobile.css";

// PWA service worker (#89): production builds only, relative scope "/".
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      /* offline shell is best-effort; the app works without it */
    });
  });
}

import "./workspace-chrome.css";
import "./composer-chrome.css";
import "./tool-chrome.css";
