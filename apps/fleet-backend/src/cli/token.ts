// First-run token bootstrap for the #175 single binary: same semantics as
// `npm run token` (apps/fleet-backend/scripts/token.ts). A fresh machine with
// no FLEET_HOME gets `$FLEET_HOME/backend.env` with a `FLEET_TOKEN` created at
// first install; existing tokens are kept (rotate explicitly with the script).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export function defaultFleetEnvFile(env = process.env): string {
  const home = env.FLEET_HOME ?? join(env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "meall-fleet");
  return env.FLEET_ENV_FILE ?? join(home, "backend.env");
}

export interface TokenDeps {
  exists: (p: string) => boolean;
  read: (p: string) => string;
  write: (p: string, text: string, mode: number) => void;
  mkdir: (p: string) => void;
  token: () => string;
}

export function defaultTokenDeps(): TokenDeps {
  return {
    exists: existsSync,
    read: (p) => readFileSync(p, "utf8"),
    write: (p, text, mode) => writeFileSync(p, text, { mode }),
    mkdir: (p) => mkdirSync(p, { recursive: true, mode: 0o700 }),
    token: () => `fleet_${randomBytes(32).toString("base64url")}`,
  };
}

export type TokenResult = { created: false; token: string } | { created: true; token: string };

/**
 * Ensure `FLEET_TOKEN=<token>` exists in `envFile` (mode 0o700 dir, 0o600 file).
 * Pure apart from the injected fs; returns the effective token and whether it
 * was newly minted.
 */
export function ensureFleetToken(envFile: string, deps: TokenDeps = defaultTokenDeps()): TokenResult {
  const text = deps.exists(envFile) ? deps.read(envFile) : "";
  const current = text.match(/^FLEET_TOKEN=(.+)$/m)?.[1];
  if (current) return { created: false, token: current };
  const token = deps.token();
  const rest = text.replace(/^FLEET_TOKEN=.*\n?/m, "");
  deps.mkdir(dirname(envFile));
  deps.write(envFile, `FLEET_TOKEN=${token}\n${rest}`, 0o600);
  return { created: true, token };
}
