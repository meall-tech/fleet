// Push-registration token (#97). The hub's admin operator key is loopback-only
// (manage.ts), which made push subscriptions impossible from remote browsers —
// the primary Web Push use case (#95). This module instead mints a dedicated,
// narrowly scoped credential: it authorizes ONLY the push subscription
// endpoints (push.ts), never management or device administration, which stay
// operator-key + loopback-only.
//
// Like the VAPID keys (push-vapid.ts) it is generated on first run into the
// hub data directory (FLEET_HOME) and persisted there with 0600 permissions,
// so every hub restart and every remote browser install keeps working.
// Overridable via FLEET_HUB_PUSH_REGISTRATION_TOKEN (must be 64 hex), e.g. to
// pin a token across container rebuilds. There is NO automatic rotation: a
// suspected leak is handled by setting the env override or manually editing
// `push-registration-token.json` in the hub data dir and restarting the hub.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

/**
 * Resolve the push-registration token. Priority: the environment override
 * (validated strictly — a malformed value fails startup rather than silently
 * weakening the scope), then the persisted file, then a freshly generated
 * token written to `<dataDir>/push-registration-token.json`.
 */
export function loadPushRegistrationToken(
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env.FLEET_HUB_PUSH_REGISTRATION_TOKEN;
  if (override !== undefined) {
    if (!TOKEN_PATTERN.test(override))
      throw Error("FLEET_HUB_PUSH_REGISTRATION_TOKEN must be 64 hex characters.");
    return override;
  }
  const file = join(dataDir, "push-registration-token.json");
  if (existsSync(file)) {
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as { token?: unknown };
      if (typeof saved.token === "string" && TOKEN_PATTERN.test(saved.token)) return saved.token;
    } catch {
      /* regenerate below */
    }
  }
  const token = randomBytes(32).toString("hex");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ token }, null, 2), { mode: 0o600 });
  return token;
}
