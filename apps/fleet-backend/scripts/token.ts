// Create (or with --rotate, replace) FLEET_TOKEN in $FLEET_HOME/backend.env and print it.
// `npm --prefix apps/fleet-sdk run net -- up <device>` does this remotely; this script is for manual setups.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const home = process.env.FLEET_HOME ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "meall-fleet");
const file = process.env.FLEET_ENV_FILE ?? join(home, "backend.env");
mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
const text = existsSync(file) ? readFileSync(file, "utf8") : "";
const current = text.match(/^FLEET_TOKEN=(.+)$/m)?.[1];
if (current && !process.argv.includes("--rotate")) {
  console.log(current);
} else {
  const token = `fleet_${randomBytes(32).toString("base64url")}`;
  const rest = text.replace(/^FLEET_TOKEN=.*\n?/m, "");
  writeFileSync(file, `FLEET_TOKEN=${token}\n${rest}`, { mode: 0o600 });
  console.log(token);
}
