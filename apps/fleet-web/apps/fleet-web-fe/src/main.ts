import { createApp } from "vue";
import App from "./App.vue";
import { initTheme } from "./design/theme";
import { initAppIcon } from "./design/appIcon";
import "./design/tokens.css";
import "./style.css";
import "./network.css";
import "./jobs.css";
import "./extensions.css";

initTheme();
initAppIcon();
createApp(App).mount("#app");

import "./mobile.css";
