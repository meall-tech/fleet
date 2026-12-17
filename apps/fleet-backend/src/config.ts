// Device configuration: $FLEET_HOME/backend.env (or $FLEET_ENV_FILE) plus CLI flags.
// Nothing here knows about specific machines; fleet-network.yaml on the operator's laptop
// writes this env file through the Fleet network deployer.
import { existsSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";

export interface BackendConfig {
  name: string;
  host: string;
  port: number;
  home: string;
  envFile: string;
  dataDir: string;
  startDirs: string[];
  packBundleDir?: string;
  /** Operator-explicit boot-time bundle refresh (#166). */
  packBundleRefresh: boolean;
  provider: string;
  token: string;
}

const expand = (p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

export function loadConfig(argv = process.argv.slice(2), env = process.env): BackendConfig {
  const flag = (key: string, fallback: string) => {
    const i = argv.indexOf(key);
    if (i < 0) return fallback;
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) throw Error(`${key} needs a value`);
    return value;
  };
  const home = expand(env.FLEET_HOME ?? join(env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "meall-fleet"));
  const envFile = expand(flag("--env-file", env.FLEET_ENV_FILE ?? join(home, "backend.env")));
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const provider = env.FLEET_PROVIDER ?? "openrouter";
  if (provider !== "faux" && !builtinProviders().some((entry) => entry.id === provider))
    throw Error(`Unsupported FLEET_PROVIDER: ${provider}`);
  const config: BackendConfig = {
    name: flag("--name", env.FLEET_DEVICE_NAME ?? hostname().replace(/\.local$/, "")),
    host: flag("--host", env.FLEET_HOST ?? "127.0.0.1"),
    port: Number(flag("--port", env.FLEET_PORT ?? "4780")),
    home,
    envFile,
    dataDir: resolve(expand(flag("--data-dir", env.FLEET_DATA_DIR ?? home))),
    startDirs: flag("--start-dirs", env.FLEET_START_DIRS ?? "~/fleet-work")
      .split(":")
      .filter(Boolean)
      .map((p) => resolve(expand(p))),
    provider,
    token: env.FLEET_TOKEN ?? "",
    packBundleDir: env.FLEET_PACK_BUNDLE_DIR ? resolve(expand(env.FLEET_PACK_BUNDLE_DIR)) : undefined,
    packBundleRefresh: ["1", "true", "yes"].includes((env.FLEET_PACK_BUNDLE_REFRESH ?? "").toLowerCase()),
  };
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
    throw Error(`Invalid port: ${config.port}`);
  if (config.token.length < 32)
    throw Error(
      `FLEET_TOKEN is missing or shorter than 32 characters (looked in ${envFile}). Create one with: npm run token`,
    );
  return config;
}
