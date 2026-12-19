// Checkout entry for the fleet web hub (./fleet ui): unchanged launcher behavior.
// All wiring lives in hub.ts; the deno-compiled fleet-backend binary calls
// startHub directly with the embedded prebuilt frontend (#174).
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { startHub } from "./hub.js";

const args = process.argv.slice(2);
const option = (key: string, fallback: string) => {
  const i = args.indexOf(key);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith("--")) throw Error(`${key} needs a value`);
  return args[i + 1];
};
const appDir = fileURLToPath(new URL("../../../", import.meta.url));
const port = Number(option("--port", process.env.FLEET_HUB_PORT ?? "4781"));
const host = option("--host", process.env.FLEET_HUB_HOST ?? "127.0.0.1");

await startHub({
  appDir,
  port,
  host,
  dev: args.includes("--dev"),
  configDirs: [process.env.FLEET_INVOKE_DIR ?? process.cwd()],
  managementFileFallback: resolve(
    process.env.FLEET_NETWORK_FILE ?? "fleet-network.yaml",
  ),
  repoRoot: resolve(appDir, "../.."),
});
