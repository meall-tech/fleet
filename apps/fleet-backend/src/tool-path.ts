// #175 real-world finding: when fleet-backend runs as the compiled binary from a
// systemd/launchd unit, it inherits the platform's minimal default PATH. Job
// workers and spawned tools (npm, npx, git, gh, cargo, …) inherit this process's
// env, so anything installed under user tool managers (nvm, mise, bun, cargo,
// Homebrew, ~/.local/bin) was invisible.
//
// adoptUserToolPath() asks the user's login shell for its configured PATH (that
// is where nvm/mise/homebrew/etc. set themselves up), filters it to safe,
// existing, absolute entries (relative or empty entries would let a working
// directory impersonate installed commands — the same rule the rollout driver
// uses) and prepends the result to env.PATH. discoverToolPath() is the static
// fallback probe used when the login shell cannot be spawned. One call at
// backend startup fixes the whole worker tree, because every child inherits
// this process's env.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

/** The user's login shell, or a sensible default. */
export function userShell(env: { SHELL?: string } = process.env, home: string = homedir()): string {
  return env.SHELL ?? (existsSync(join(home, ".zshrc")) ? "/bin/zsh" : "/bin/bash");
}

/**
 * Ask the login shell for its configured PATH (`$SHELL -l -c 'printf %s $PATH'`),
 * then return its absolute, existing, deduplicated entries in shell order.
 * Null when the shell cannot be spawned or yields nothing usable.
 */
export async function adoptUserShellPath(
  env: { SHELL?: string } = process.env,
  home: string = homedir(),
  execImpl: typeof execFileP | null = null,
): Promise<string[] | null> {
  try {
    const run = execImpl ?? execFileP;
    const { stdout } = await run(userShell(env, home), ["-l", "-c", "printf %s \"$PATH\""], {
      timeout: 10_000,
      cwd: home,
      env: { HOME: home, PATH: process.env.PATH ?? "/usr/bin:/bin" },
    });
    const dirs = stdout
      .split(":")
      .map((entry) => entry.trim())
      .filter((entry) => entry.startsWith("/") && !entry.includes("//"));
    const seen = new Set<string>();
    return dirs.filter((dir) => {
      if (seen.has(dir)) return false;
      seen.add(dir);
      try {
        return statSync(dir).isDirectory();
      } catch {
        return false;
      }
    });
  } catch {
    return null;
  }
}

/** Static fallback probe: common tool dirs on Linux/macOS, existing only. */
export function discoverToolPath(home: string = homedir()): string[] {
  const candidates = [
    join(home, ".local", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".cargo", "bin"),
    join(home, "go", "bin"),
    join(home, ".local", "share", "mise", "shims"),
    ...(function nvmBins() {
      const base = join(home, ".nvm", "versions", "node");
      try {
        return readdirSync(base)
          .filter((entry) => statSync(join(base, entry, "bin")).isDirectory())
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
          .map((entry) => join(base, entry, "bin"));
      } catch {
        return [];
      }
    })(),
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    "/usr/local/sbin",
  ];
  return candidates.filter((dir) => {
    try {
      return statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
}

/**
 * Prepend discovered tool dirs to env.PATH (deduplicated, existing only) and
 * return the new PATH. Never removes entries; never fails the process — a
 * missing/odd filesystem just yields fewer candidates.
 */
export function augmentToolPath(
  env: { PATH?: string },
  additions: readonly string[],
): string {
  const current = (env.PATH ?? "/usr/local/bin:/usr/bin:/bin").split(":").filter(Boolean);
  const merged = [...new Set([...additions, ...current])].join(":");
  env.PATH = merged;
  return merged;
}

/** True when the given PATH resolves npm (the failure this module exists for). */
export function pathResolvesNpm(pathValue: string, exists = existsSync): boolean {
  for (const dir of pathValue.split(":")) {
    if (!dir) continue;
    try {
      if (exists(join(dir, "npm")) && statSync(join(dir, "npm")).isFile()) return true;
    } catch {
      continue;
    }
  }
  return false;
}
