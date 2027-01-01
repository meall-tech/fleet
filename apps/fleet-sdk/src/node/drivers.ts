import { randomBytes } from "node:crypto";
// One driver per device kind. Drivers know kinds and services, never machines:
// every machine-specific fact comes from fleet-network.yaml.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import type { DeviceKind } from "../api.js";
import { DpiClient } from "../client.js";
import { syncConfigToRegistry, type NetDevice, type NetworkConfig } from "./config.js";
import { NetworkRegistry } from "./registry.js";
import { exeDev, q, remote, rsync, run, shPath, sleep } from "./ops.js";
import { requireDockerBuildInputs } from "./docker-build.js";
import { deploymentRoot, requireSourceDeployInputs } from "./source-checkout.js";
import { desktopPasswordMount } from "./docker-device.js";

export interface DriverContext {
  config: NetworkConfig;
  registry: NetworkRegistry;
  args: string[];
  log: (line: string) => void;
  /** Refuse to adopt resources when provisioning from the hub. */
  freshOnly?: boolean;
  desktopPasswordFile?: string;
}

export type Verb =
  | "up"
  | "create"
  | "provision"
  | "deploy"
  | "env"
  | "service"
  | "expose"
  | "register"
  | "restart"
  | "down"
  | "logs"
  | "destroy"
  | "uninstall"
  | "attach"
  | "update"
  | "rotate";

export type Driver = Partial<Record<Verb, (device: NetDevice, ctx: DriverContext) => Promise<void>>>;

export const SERVICE_LABEL = "com.meall.fleet.backend";
export const SYSTEMD_UNIT = "meall-fleet-backend";
const NVM_INSTALL = "https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh";

/** Run a script locally (kind local) or on the device over ssh. */
function exec(device: NetDevice, script: string, options: { echo?: boolean; timeoutMs?: number; allowFail?: boolean } = {}) {
  if (device.kind === "local")
    return run("sh", ["-s"], {
      ...options,
      stdin: `set -e\nexport NVM_DIR="$HOME/.nvm"\n[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1 || true\n${script}`,
    });
  return remote(device, script, options);
}

function localEnv(config: NetworkConfig): Record<string, string> {
  const file = join(config.root, ".env");
  const out: Record<string, string> = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

// ------------------------------------------------------------------ shared steps

async function facts(device: NetDevice) {
  const out = (
    await exec(device, `echo "HOME=$HOME"; echo "USER=$(id -un)"; echo "NODE=$(nvm which ${device.node} 2>/dev/null || command -v node || true)"; printf 'TOOL_PATH=%s\\n' "$PATH"`)
  ).stdout;
  const get = (k: string) => out.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1]?.trim() ?? "";
  return { home: get("HOME"), user: get("USER"), node: get("NODE"), path: get("TOOL_PATH") };
}

const abs = (p: string, home: string) => (p === "~" ? home : p.startsWith("~/") ? `${home}/${p.slice(2)}` : p);

async function provision(device: NetDevice, ctx: DriverContext) {
  ctx.log(`provision ${device.id}: nvm + node ${device.node}`);
  const apt =
    device.kind === "exe-dev"
      ? `if command -v apt-get >/dev/null; then sudo -n apt-get update -qq >/dev/null && sudo -n DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git rsync curl build-essential ripgrep >/dev/null; fi\n`
      : "";
  const result = await exec(
    device,
    `${apt}if [ ! -s "$NVM_DIR/nvm.sh" ]; then curl -fsSL ${NVM_INSTALL} | PROFILE=/dev/null bash >/dev/null; fi
. "$NVM_DIR/nvm.sh"
nvm install ${device.node} >/dev/null 2>&1
echo "node: $(nvm which ${device.node})"`,
    { timeoutMs: 900_000 },
  );
  ctx.log(result.stdout.trim());
}

async function deploy(device: NetDevice, ctx: DriverContext) {
  requireSourceDeployInputs(deploymentRoot(ctx.config), device.service);
  const code = device.codeDir.replace(/^~\//, "");
  ctx.log(`deploy ${device.id}: sync apps/fleet-backend + apps/fleet-sdk → ${device.codeDir}/apps`);
  await exec(
    device,
    `mkdir -p "${shPath(device.codeDir)}/apps" "${shPath(device.codeDir)}/e2e" "${shPath(device.homeDir)}" && chmod 700 "${shPath(device.homeDir)}"`,
  );
  await rsync(device, ["apps/fleet-backend", "apps/fleet-sdk"], `${code}/apps/`, deploymentRoot(ctx.config));
  // Core pack bundle: sources plus prebuilt inactive-install archives (#154).
  if (existsSync(join(deploymentRoot(ctx.config), "packs", "bundle.json"))) {
    await rsync(device, ["packs"], `${code}/packs/`, deploymentRoot(ctx.config));
    const manifest = JSON.parse(readFileSync(join(deploymentRoot(ctx.config), "packs/bundle.json"), "utf8"));
    for (const pack of manifest.packs ?? []) {
      if (typeof pack.archive !== "string" || !/^dist\/[A-Za-z0-9][A-Za-z0-9._-]*\.zip$/.test(pack.archive)) throw Error("Invalid bundled archive path");
      await exec(device, `mkdir -p "${shPath(device.codeDir)}/dist"`);
      // Explicit archive files, not all of dist (which can contain unrelated builds).
      await rsync(device, [pack.archive.split("/").at(-1)!], `${code}/dist/`, join(deploymentRoot(ctx.config), dirname(pack.archive)));
    }
  }
  const hasUi = await exec(device, `if [ -f "${shPath(device.codeDir)}/apps/fleet-web/package.json" ]; then echo yes; fi`);
  if (hasUi.stdout.trim() === "yes") {
    requireDockerBuildInputs(deploymentRoot(ctx.config));
    ctx.log(`deploy ${device.id}: sync Docker sandbox build inputs for installed Web UI`);
    await exec(device, `mkdir -p "${shPath(device.codeDir)}/vendor"`);
    await rsync(device, ["vendor/tuxee"], `${code}/vendor/`, deploymentRoot(ctx.config));
    await rsync(device, [".dockerignore"], `${code}/`, deploymentRoot(ctx.config));
  }
  await exec(device, `rm -rf "${shPath(device.codeDir)}/apps/mock-repo-template"`);
  ctx.log(`deploy ${device.id}: npm ci`);
  await exec(
    device,
    `cd "${shPath(device.codeDir)}/apps/fleet-sdk" && nvm exec ${device.node} npm ci --no-audit --no-fund --loglevel=error >/dev/null && cd ../fleet-backend && nvm exec ${device.node} npm ci --no-audit --no-fund --loglevel=error >/dev/null && echo installed`,
    { timeoutMs: 900_000 },
  );
}

/** Write <home>/backend.env, keeping an existing token unless rotating. Secrets travel on stdin. */
async function writeEnv(device: NetDevice, ctx: DriverContext, rotate = false) {
  const local = localEnv(ctx.config);
  const missing = device.envKeys.filter((k) => !(local[k] ?? process.env[k]));
  if (missing.length) ctx.log(`warning: ${missing.join(", ")} not found in ${join(ctx.config.root, ".env")} or the environment`);
  const home = shPath(device.homeDir);
  const bundleEntries = device.kind === "local"
    ? (localBinary(device) ? [`FLEET_PACK_BUNDLE_DIR=${device.homeDir}/pack-bundle`] : existsSync(join(deploymentRoot(ctx.config), "packs", "bundle.json")) ? [`FLEET_PACK_BUNDLE_DIR=${deploymentRoot(ctx.config)}`] : [])
    : [`FLEET_PACK_BUNDLE_DIR=${device.codeDir}`];
  const body = [
    `FLEET_DEVICE_NAME=${device.id}`,
    `FLEET_PORT=${device.port}`,
    `FLEET_HOST=${device.host}`,
    `FLEET_START_DIRS=${device.startDirs.join(":")}`,
    ...bundleEntries,
    ...device.envKeys.flatMap((k) => {
      const v = local[k] ?? process.env[k];
      return v && !/[\n\r]/.test(v) ? [`${k}=${v}`] : [];
    }),
    ...Object.entries(device.env).map(([k, v]) => `${k}=${v}`),
  ].join("\n");
  const replaceKeys = ["FLEET_TOKEN", "FLEET_DEVICE_NAME", "FLEET_PORT", "FLEET_HOST", "FLEET_START_DIRS", "FLEET_PACK_BUNDLE_DIR", ...device.envKeys, ...Object.keys(device.env)];
  const preserveEnv = `EXTRA=$(grep -Ev '^(${replaceKeys.join("|")})=' "$F" 2>/dev/null || true)`;
  const mkStartDirs = device.startDirs.map((r) => `mkdir -p "${shPath(r)}"`).join("\n");
  await exec(
    device,
    `umask 077
mkdir -p "${home}"
F="${home}/backend.env"
${preserveEnv}
TOKEN=$(grep '^FLEET_TOKEN=' "$F" 2>/dev/null | head -1 | cut -d= -f2- || true)
if [ -z "$TOKEN" ] || [ "${rotate ? 1 : 0}" = 1 ]; then TOKEN="fleet_$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\\n')"; fi
printf 'FLEET_TOKEN=%s\\n' "$TOKEN" > "$F.tmp"
cat >> "$F.tmp" <<'FLEET_ENV_EOF'
${body}
FLEET_ENV_EOF
printf '%s\\n' "$EXTRA" >> "$F.tmp"
mv "$F.tmp" "$F"
if ! grep -q '^FLEET_PROVIDER=' "$F"; then printf 'FLEET_PROVIDER=faux\\n' >> "$F"; fi
chmod 600 "$F"
${mkStartDirs}
echo "env ok"`,
  );
  ctx.log(`env ${device.id}: ${device.homeDir}/backend.env written (${rotate ? "token rotated" : "token kept or created"})`);
}

function fill(template: string, values: Record<string, string>) {
  return template.replace(/__([A-Z_]+)__/g, (m, key: string) => {
    if (!(key in values)) throw Error(`Template placeholder ${m} has no value`);
    return values[key];
  });
}

function localBinary(device: NetDevice): string | undefined {
  return device.kind === "local" ? process.env.FLEET_BINARY_PATH : undefined;
}

function localBinaryEnv(device: NetDevice): NodeJS.ProcessEnv {
  const home = device.homeDir === "~" ? homedir() : device.homeDir.startsWith("~/") ? join(homedir(), device.homeDir.slice(2)) : resolve(device.homeDir);
  return { ...process.env, FLEET_HOME: home, FLEET_ENV_FILE: join(home, "backend.env") };
}

async function installService(device: NetDevice, ctx: DriverContext) {
  if (!device.service) throw Error(`${device.id} has no service in fleet-network.yaml`);
  const binary = localBinary(device);
  if (binary) {
    await run(binary, ["install", "--core"], { env: localBinaryEnv(device), echo: true });
    return;
  }
  const f = await facts(device);
  if (!f.node) throw Error(`${device.id}: node ${device.node} not found; run: npm --prefix apps/fleet-sdk run net -- provision ${device.id}`);
  const app = device.kind === "local" ? join(deploymentRoot(ctx.config), "apps/fleet-backend") : `${abs(device.codeDir, f.home)}/apps/fleet-backend`;
  const fleetHome = abs(device.homeDir, f.home);
  const nodeDir = f.node.replace(/\/node$/, "");
  // Preserve the operator's tool managers and user bins, but pin Fleet's Node first.
  // Empty/relative entries would let a workspace impersonate installed commands.
  const commandPath = [...new Set([
    nodeDir, ...f.path.split(":"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin",
  ].filter(isAbsolute))].join(":");
  const values = {
    LABEL: SERVICE_LABEL,
    UNIT: SYSTEMD_UNIT,
    NODE: f.node,
    APP: app,
    HOME: f.home,
    USER: f.user,
    FLEET_HOME: fleetHome,
    LOG: `${fleetHome}/backend.log`,
    PATH: commandPath,
  };
  const deployDir = join(deploymentRoot(ctx.config), "apps/fleet-backend/deploy");
  if (device.service === "launchd") {
    const plist = fill(readFileSync(join(deployDir, "fleet-backend.plist"), "utf8"), {
      ...values, PATH: commandPath.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    });
    await exec(
      device,
      `P="$HOME/Library/LaunchAgents/${SERVICE_LABEL}.plist"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$P" <<'FLEET_PLIST_EOF'
${plist}
FLEET_PLIST_EOF
launchctl bootout gui/$(id -u)/${SERVICE_LABEL} 2>/dev/null || true
for i in 1 2 3 4 5; do launchctl bootstrap gui/$(id -u) "$P" 2>/dev/null && break; sleep 1; done
launchctl print gui/$(id -u)/${SERVICE_LABEL} >/dev/null && echo "launchd ok"`,
    );
  } else {
    // Symmetry with the binary install (#issue follow-up): the checkout core
    // installs as a systemd USER unit — no sudo, same unit name and ownership
    // rules as the binary's own user service. A legacy system-level unit is
    // not touched here; see `fleet migrate` / the printed hint.
    const unit = fill(readFileSync(join(deployDir, "fleet-backend-user.service"), "utf8"), {
      ...values, PATH: commandPath.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%"),
    });
    const legacy = await exec(
      device,
      `if [ -f /etc/systemd/system/${SYSTEMD_UNIT}.service ]; then echo legacy; fi`,
      { allowFail: true },
    );
    if (legacy.stdout.includes("legacy")) {
      ctx.log(
        `service ${device.id}: a legacy system-level unit /etc/systemd/system/${SYSTEMD_UNIT}.service exists. ` +
          "It will keep running; remove it with `sudo systemctl disable --now meall-fleet-backend.service && sudo rm /etc/systemd/system/meall-fleet-backend.service && sudo systemctl daemon-reload` (or `fleet migrate`), then re-run this command.",
      );
    }
    await exec(
      device,
      `UNIT_DIR=\${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
mkdir -p "$UNIT_DIR"
cat > "$UNIT_DIR/${SYSTEMD_UNIT}.service" <<'FLEET_UNIT_EOF'
${unit}
FLEET_UNIT_EOF
# Boot-start without a login session when lingering is permitted; never fatal.
loginctl enable-linger 2>/dev/null || true
systemctl --user daemon-reload
systemctl --user enable ${SYSTEMD_UNIT} >/dev/null 2>&1
systemctl --user restart ${SYSTEMD_UNIT}
echo "systemd ok"`,
    );
  }
  ctx.log(`service ${device.id}: ${device.service} installed and started`);
}

async function serviceCommand(device: NetDevice, action: "restart" | "down") {
  if (device.service === "launchd")
    return exec(
      device,
      action === "restart"
        ? `launchctl kickstart -k gui/$(id -u)/${SERVICE_LABEL}`
        : `launchctl bootout gui/$(id -u)/${SERVICE_LABEL} 2>/dev/null || true`,
    );
  if (device.service === "systemd")
    return exec(device, `systemctl --user ${action === "restart" ? "restart" : "stop"} ${SYSTEMD_UNIT}`);
  throw Error(`${device.id} has no service; it runs with \`npm --prefix apps/fleet-backend start\``);
}
async function uninstall(device: NetDevice, ctx: DriverContext) {
  if (device.service === "launchd") {
    await exec(device, `launchctl bootout gui/$(id -u)/${SERVICE_LABEL} 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/${SERVICE_LABEL}.plist"`);
  } else if (device.service === "systemd") {
    // User-scope removal (no sudo), matching the user-unit install. A legacy
    // system-level unit is only removed when passwordless sudo already works;
    // otherwise the operator gets the exact commands instead of a prompt.
    const unitDir = '\${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user';
    await exec(device, `systemctl --user disable --now ${SYSTEMD_UNIT} >/dev/null 2>&1 || true
rm -f "$UNIT_DIR/${SYSTEMD_UNIT}.service" "$HOME/.config/systemd/user/${SYSTEMD_UNIT}.service"
systemctl --user daemon-reload 2>/dev/null || true`);
    const legacy = await exec(
      device,
      `if [ -f /etc/systemd/system/${SYSTEMD_UNIT}.service ]; then sudo -n sh -c "systemctl disable --now ${SYSTEMD_UNIT} >/dev/null 2>&1 || true; rm -f /etc/systemd/system/${SYSTEMD_UNIT}.service; systemctl daemon-reload" 2>/dev/null; if [ -f /etc/systemd/system/${SYSTEMD_UNIT}.service ]; then echo legacy-kept; fi; fi`,
      { allowFail: true },
    );
    if (legacy.stdout.includes("legacy-kept")) {
      ctx.log(
        `uninstall ${device.id}: a legacy system-level unit /etc/systemd/system/${SYSTEMD_UNIT}.service needs sudo to remove: ` +
          "`sudo systemctl disable --now meall-fleet-backend.service && sudo rm /etc/systemd/system/meall-fleet-backend.service && sudo systemctl daemon-reload` (or `fleet migrate`).",
      );
    }
  } else throw Error(`${device.id} has no installed Fleet service to uninstall`);
  if (device.kind !== "local")
    await exec(device, `rm -rf "${shPath(device.codeDir)}/apps/fleet-backend" "${shPath(device.codeDir)}/apps/fleet-sdk" "${shPath(device.codeDir)}/apps/mock-repo-template"`);
  if (ctx.args.includes("--purge")) await exec(device, `rm -rf "${shPath(device.homeDir)}"`);
  ctx.log(`uninstall ${device.id}: service and Fleet code removed${ctx.args.includes("--purge") ? "; core data erased" : "; core data retained"}`);
}


async function register(device: NetDevice, ctx: DriverContext) {
  syncConfigToRegistry(ctx.config, ctx.registry);
  const token = (await exec(device, `grep '^FLEET_TOKEN=' "${shPath(device.homeDir)}/backend.env" | head -1 | cut -d= -f2-`)).stdout.trim();
  if (!token) throw Error(`${device.id}: no FLEET_TOKEN in ${device.homeDir}/backend.env; run: npm --prefix apps/fleet-sdk run net -- env ${device.id}`);
  ctx.registry.setToken(device.id, token);
  ctx.registry.forgetUid(device.id);
  ctx.log(`register ${device.id}: token stored in ${ctx.registry.path}`);
}

export async function waitOnline(device: NetDevice, ctx: DriverContext, timeoutMs = 90_000) {
  const token = ctx.registry.get(device.id)?.token;
  if (!token) throw Error(`${device.id} has no token; run: npm --prefix apps/fleet-sdk run net -- register ${device.id}`);
  const client = new DpiClient(device.url, token);
  const end = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < end) {
    try {
      const info = await client.device({ timeoutMs: 5000 });
      if (ctx.freshOnly && info.apiVersion !== 1) throw Error("Core API version is incompatible");
      ctx.log(`online ${device.id}: ${device.url} (${info.name}, uid ${info.uid}, ${info.models.length} models)`);
      return info;
    } catch (e) {
      last = (e as Error).message;
      await sleep(2000);
    }
  }
  throw Error(`${device.id} did not come online at ${device.url}: ${last}`);
}

async function logs(device: NetDevice, ctx: DriverContext) {
  const n = Number(ctx.args[0] ?? 80) || 80;
  const out = await exec(device, `tail -n ${n} "${shPath(device.homeDir)}/backend.log" 2>/dev/null || echo "(no log yet at ${device.homeDir}/backend.log)"`);
  process.stdout.write(out.stdout);
}

// ------------------------------------------------------------------ drivers

const sshDriver: Driver = {
  provision,
  deploy,
  env: (d, ctx) => writeEnv(d, ctx),
  rotate: async (d, ctx) => {
    await writeEnv(d, ctx, true);
    await serviceCommand(d, "restart");
    await register(d, ctx);
  },
  service: installService,
  register,
  restart: async (d, ctx) => {
    await serviceCommand(d, "restart");
    ctx.log(`restart ${d.id}: done`);
  },
  down: async (d, ctx) => {
    await serviceCommand(d, "down");
    ctx.log(`down ${d.id}: stopped`);
  },
  uninstall,
  logs,
  async attach(d, ctx) {
    await register(d, ctx);
    await waitOnline(d, ctx);
  },
  async update(d, ctx) {
    requireSourceDeployInputs(deploymentRoot(ctx.config), d.service);
    await provision(d, ctx);
    await deploy(d, ctx);
    await writeEnv(d, ctx);
    await installService(d, ctx);
    await register(d, ctx);
    await waitOnline(d, ctx);
  },
  async up(d, ctx) {
    requireSourceDeployInputs(deploymentRoot(ctx.config), d.service);
    await provision(d, ctx);
    await deploy(d, ctx);
    await writeEnv(d, ctx);
    await installService(d, ctx);
    await register(d, ctx);
    await waitOnline(d, ctx);
  },
};

export async function exeVms(): Promise<string[]> {
  const out = await exeDev<{ vms?: { vm_name?: string; name?: string; dns_name?: string }[] }>(["ls"]);
  if (!Array.isArray(out.vms)) throw Error("Could not verify exe.dev VM inventory");
  return out.vms.map((v) => v.vm_name ?? v.name ?? (v.dns_name ?? "").replace(/\.exe\.xyz$/, ""));
}

async function exeCreate(device: NetDevice, ctx: DriverContext) {
  const vm = device.vm!;
  if ((await exeVms()).includes(vm)) {
    if (ctx.freshOnly) throw Error("An exe.dev VM already exists with this name");
    ctx.log(`create ${device.id}: VM ${vm} already exists`);
  } else {
    const c = device.create ?? {};
    ctx.log(`create ${device.id}: ssh exe.dev new --name=${vm}`);
    await exeDev(
      [
        "new",
        `--name=${vm}`,
        ...(c.cpu ? [`--cpu=${c.cpu}`] : []),
        ...(c.memory ? [`--memory=${c.memory}`] : []),
        ...(c.disk ? [`--disk=${c.disk}`] : []),
      ],
      300_000,
    );
  }
  for (let i = 0; i < 40; i++) {
    const ok = await run("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "StrictHostKeyChecking=accept-new", device.ssh!, "echo READY"], {
      allowFail: true,
      timeoutMs: 20_000,
    });
    if (ok.stdout.includes("READY")) return ctx.log(`create ${device.id}: ssh ${device.ssh} ready`);
    await sleep(3000);
  }
  throw Error(`${device.id}: ${device.ssh} never accepted ssh`);
}

async function exeExpose(device: NetDevice, ctx: DriverContext) {
  await exeDev(["share", "port", device.vm!, String(device.port)]);
  await exeDev(["share", "set-public", device.vm!]);
  ctx.log(`expose ${device.id}: ${device.url} → :${device.port}, public (the bearer token is the gate)`);
}

async function exeDestroy(device: NetDevice, ctx: DriverContext) {
  const vm = device.vm!;
  if (!(await exeVms()).includes(vm)) return ctx.log(`destroy ${device.id}: VM ${vm} does not exist`);
  if (!ctx.args.includes("--yes")) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`Destroy exe.dev VM ${vm} and its disk? Type the VM name to confirm: `);
    rl.close();
    if (answer.trim() !== vm) return ctx.log("destroy: cancelled");
  }
  await exeDev(["rm", vm], 120_000);
  ctx.registry.forgetUid(device.id);
  ctx.log(`destroy ${device.id}: VM ${vm} removed`);
}

const exeDevDriver: Driver = {
  ...sshDriver,
  create: exeCreate,
  expose: exeExpose,
  destroy: exeDestroy,
  async up(d, ctx) {
    requireSourceDeployInputs(deploymentRoot(ctx.config), d.service);
    await exeCreate(d, ctx);
    await provision(d, ctx);
    await deploy(d, ctx);
    await writeEnv(d, ctx);
    await installService(d, ctx);
    await exeExpose(d, ctx);
    await register(d, ctx);
    await waitOnline(d, ctx);
  },
};

const localDriver: Driver = {
  env: (d, ctx) => writeEnv(d, ctx),
  register,
  logs,
  rotate: async (d, ctx) => {
    await writeEnv(d, ctx, true);
    await register(d, ctx);
    if (d.service) await serviceCommand(d, "restart");
    else ctx.log("restart the local backend to use the new token");
  },
  service: installService,
  restart: async (d, ctx) => {
    await serviceCommand(d, "restart");
    ctx.log(`restart ${d.id}: done`);
  },
  down: async (d, ctx) => {
    await serviceCommand(d, "down");
    ctx.log(`down ${d.id}: stopped`);
  },
  async attach(d, ctx) {
    await register(d, ctx);
    await waitOnline(d, ctx);
  },
  async update(d, ctx) {
    if (!localBinary(d)) await exec(d, `cd "${deploymentRoot(ctx.config)}/apps/fleet-sdk" && npm ci --no-audit --no-fund --loglevel=error && cd ../fleet-backend && npm ci --no-audit --no-fund --loglevel=error`, { timeoutMs: 900_000 });
    await writeEnv(d, ctx);
    await installService(d, ctx);
    await register(d, ctx);
    await waitOnline(d, ctx);
  },
  uninstall,
  async up(d, ctx) {
    ctx.log(`install ${d.id}: ${localBinary(d) ? "binary core (no Node/npm required)" : "backend dependencies"}`);
    if (!localBinary(d)) await exec(d, `cd "${deploymentRoot(ctx.config)}/apps/fleet-sdk" && npm ci --no-audit --no-fund --loglevel=error && cd ../fleet-backend && npm ci --no-audit --no-fund --loglevel=error`, { timeoutMs: 900_000 });
    await writeEnv(d, ctx);
    await register(d, ctx);
    if (d.service) {
      await installService(d, ctx);
      await waitOnline(d, ctx);
    } else if (localBinary(d)) ctx.log(`up ${d.id}: env ready. Start it with FLEET_HOME=${q(localBinaryEnv(d).FLEET_HOME!)} ${q(localBinary(d)!)} serve`);
    else ctx.log(`up ${d.id}: env ready. Start it with: npm --prefix apps/fleet-backend start   (it reads ${d.homeDir}/backend.env)`);
  },
};

const urlDriver: Driver = {
  async register(d, ctx) {
    syncConfigToRegistry(ctx.config, ctx.registry);
    const i = ctx.args.indexOf("--token-file");
    const tokenFile = i >= 0 ? ctx.args[i + 1] : undefined;
    if (i >= 0 && !tokenFile) throw Error("--token-file needs a path");
    const token = tokenFile
      ? readFileSync(tokenFile, "utf8").trim()
      : d.tokenEnv
        ? process.env[d.tokenEnv] ?? ctx.registry.get(d.id)?.token
        : ctx.registry.get(d.id)?.token;
    if (!token) throw Error(`${d.id} is a url device: set its token environment variable, pass --token-file <path>, or import a network bundle`);
    ctx.registry.setToken(d.id, token);
    ctx.registry.forgetUid(d.id);
    ctx.log(`register ${d.id}: token stored`);
  },
  async up(d, ctx) {
    await urlDriver.register!(d, ctx);
    await waitOnline(d, ctx);
  },
};
// URL attachment registers and verifies an existing core; it has no install path.
urlDriver.attach = urlDriver.up;

const dockerName = (d: NetDevice) => `meall-fleet-${d.id}`;
const dockerImage = (d: NetDevice) => `meall-fleet-sandbox:${d.id}`;
const dockerDataVolume = (d: NetDevice) => `meall-fleet-${d.id}-data`;
const dockerWorkVolume = (d: NetDevice) => `meall-fleet-${d.id}-work`;
const dockerTuxeeStateVolume = (d: NetDevice) => `meall-fleet-${d.id}-tuxee-state`;
const dockerTuxeeRootVolume = (d: NetDevice) => `meall-fleet-${d.id}-tuxee-root`;
const dockerTuxeeInitVolume = (d: NetDevice) => `meall-fleet-${d.id}-tuxee-init`;

async function dockerToken(d: NetDevice, ctx: DriverContext) {
  const cached = ctx.registry.get(d.id)?.token;
  if (cached) return cached;
  const out = await run("docker", ["exec", dockerName(d), "sh", "-lc", "sed -n 's/^FLEET_TOKEN=//p' /var/lib/meall-fleet/backend.env"]);
  if (!out.stdout.trim()) throw Error(`${d.id}: no token in Docker core volume`);
  return out.stdout.trim();
}

const dockerDriver: Driver = {
  async up(d, ctx) {
    const container = dockerName(d);
    const found = await run("docker", ["inspect", "--format", "{{ index .Config.Labels \"meall.fleet.device\" }}", container], { allowFail: true });
    let token: string;
    if (found.code === 0) {
      if (ctx.freshOnly) throw Error("A Docker container already exists with this name");
      if (found.stdout.trim() !== d.id) throw Error(`Docker container ${container} exists but is not managed by Fleet`);
      const state = await run("docker", ["inspect", "--format", "{{.State.Running}}", container]);
      if (state.stdout.trim() !== "true") await run("docker", ["start", container]);
      token = await dockerToken(d, ctx);
      ctx.log(`up ${d.id}: existing Fleet container started`);
    } else {
      requireDockerBuildInputs(deploymentRoot(ctx.config));
      const image = dockerImage(d);
      const data = dockerDataVolume(d);
      const work = dockerWorkVolume(d);
      if (ctx.freshOnly) {
        const volumes = await run("docker", ["volume", "ls", "--format", "{{.Name}}"], { timeoutMs: 15000 });
        const existing = new Set(volumes.stdout.split(/\r?\n/));
        if ([data, work, dockerTuxeeStateVolume(d), dockerTuxeeRootVolume(d), dockerTuxeeInitVolume(d)].some((name) => existing.has(name))) {
          throw Error("Existing Docker data requires explicit recovery or cleanup");
        }
      }
      ctx.log(`build ${d.id}: MeAll Fleet Tuxee sandbox image`);
      await run("docker", ["build", "--progress=plain", "-f", "apps/fleet-backend/Dockerfile.tuxee", "-t", image, "."], {
        cwd: deploymentRoot(ctx.config), timeoutMs: 1_800_000, echo: !ctx.freshOnly,
      });
      for (const volume of [data, work, dockerTuxeeStateVolume(d), dockerTuxeeRootVolume(d), dockerTuxeeInitVolume(d)])
        await run("docker", ["volume", "create", volume]);
      const saved = await run("docker", [
        "run", "--rm", "--volume", `${data}:/var/lib/meall-fleet`, "--entrypoint", "sh", image,
        "-lc", "sed -n 's/^FLEET_TOKEN=//p' /var/lib/meall-fleet/backend.env 2>/dev/null | head -1",
      ], { allowFail: true });
      token = ctx.registry.get(d.id)?.token ?? (saved.stdout.trim() || `fleet_${randomBytes(32).toString("base64url")}`);
      const env = { ...process.env, FLEET_TOKEN: token };
      await run("docker", [
        "run", "--rm", "--volume", `${data}:/var/lib/meall-fleet`, "--env", "FLEET_TOKEN",
        "--env", `FLEET_DEVICE_NAME=${d.id}`, image, "sh", "-lc",
        "umask 077; F=/var/lib/meall-fleet/backend.env; if [ -f \"$F\" ]; then if grep -q '^FLEET_TOKEN=' \"$F\"; then sed \"s/^FLEET_TOKEN=.*/FLEET_TOKEN=$FLEET_TOKEN/\" \"$F\" > \"$F.tmp\" && mv \"$F.tmp\" \"$F\"; else printf '\\nFLEET_TOKEN=%s\\n' \"$FLEET_TOKEN\" >> \"$F\"; fi; else printf 'FLEET_TOKEN=%s\\nFLEET_PROVIDER=faux\\nFLEET_DEVICE_NAME=%s\\nFLEET_PORT=4780\\nFLEET_HOST=0.0.0.0\\nFLEET_START_DIRS=/workspace\\n' \"$FLEET_TOKEN\" \"$FLEET_DEVICE_NAME\" > \"$F\"; fi; chmod 600 \"$F\"",
      ], { env, timeoutMs: 30_000 });
      ctx.log(`start ${d.id}: starting Docker container`);
      await run("docker", [
        "run", "--detach", "--name", container, "--label", `meall.fleet.device=${d.id}`,
        "--restart", "unless-stopped",
        "--publish", `${d.dockerBind ?? "127.0.0.1"}:${d.port}:4780`,
        "--publish", `${d.dockerBind ?? "127.0.0.1"}:${d.desktopPort}:80`,
        "--volume", `${data}:/var/lib/meall-fleet`, "--volume", `${work}:/workspace`,
        "--volume", `${dockerTuxeeStateVolume(d)}:/var/lib/tuxee`,
        "--volume", `${dockerTuxeeRootVolume(d)}:/root`,
        "--volume", `${dockerTuxeeInitVolume(d)}:/init`,
        ...desktopPasswordMount(d.id, ctx.desktopPasswordFile),
        "--env", "FLEET_ENV_FILE=/var/lib/meall-fleet/backend.env", image,
      ], { timeoutMs: 60_000 });
      ctx.log(`up ${d.id}: Tuxee desktop http://127.0.0.1:${d.desktopPort}; Fleet API ${d.url}; persistent Fleet/workspace/Tuxee volumes`);
    }
    syncConfigToRegistry(ctx.config, ctx.registry);
    ctx.registry.setToken(d.id, token);
    ctx.registry.forgetUid(d.id);
    await waitOnline(d, ctx);
  },
  async attach(d, ctx) {
    const container = dockerName(d);
    const found = await run("docker", ["inspect", "--format", "{{ index .Config.Labels \"meall.fleet.device\" }}", container], { allowFail: true });
    if (found.code !== 0 || found.stdout.trim() !== d.id) throw Error(`${d.id}: no Fleet-managed Docker core exists to attach`);
    const state = await run("docker", ["inspect", "--format", "{{.State.Running}}", container]);
    if (state.stdout.trim() !== "true") throw Error(`${d.id}: Docker core is stopped; start it explicitly before attaching`);
    syncConfigToRegistry(ctx.config, ctx.registry);
    ctx.registry.setToken(d.id, await dockerToken(d, ctx));
    await waitOnline(d, ctx);
  },
  async update(d, ctx) {
    requireDockerBuildInputs(deploymentRoot(ctx.config));
    const container = dockerName(d);
    const found = await run("docker", ["inspect", "--format", "{{ index .Config.Labels \"meall.fleet.device\" }}", container], { allowFail: true });
    if (found.code !== 0 || found.stdout.trim() !== d.id) throw Error(`${d.id}: no Fleet-managed Docker core exists to update`);
    await run("docker", ["rm", "--force", container]);
    await dockerDriver.up!(d, ctx);
  },
  async restart(d, ctx) { await run("docker", ["restart", dockerName(d)]); ctx.log(`restart ${d.id}: done`); },
  async down(d, ctx) { await run("docker", ["stop", dockerName(d)]); ctx.log(`down ${d.id}: stopped; persistent volumes retained`); },
  async logs(d, ctx) {
    const n = String(Math.max(1, Number(ctx.args[0] ?? 80) || 80));
    const result = await run("docker", ["logs", "--tail", n, dockerName(d)], { allowFail: true });
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    if (result.code) throw Error(`Could not read logs for ${d.id}`);
  },
  async destroy(d, ctx) {
    await run("docker", ["rm", "--force", dockerName(d)], { allowFail: true });
    if (ctx.args.includes("--purge")) {
      await run("docker", ["volume", "rm", dockerDataVolume(d), dockerWorkVolume(d), dockerTuxeeStateVolume(d), dockerTuxeeRootVolume(d), dockerTuxeeInitVolume(d)], { allowFail: true });
      await run("docker", ["image", "rm", dockerImage(d)], { allowFail: true });
      ctx.log(`destroy ${d.id}: container, persistent data and image removed`);
    } else ctx.log(`destroy ${d.id}: container removed; persistent volumes retained`);
  },
};

export const drivers: Record<DeviceKind, Driver> = {
  local: localDriver,
  ssh: sshDriver,
  "exe-dev": exeDevDriver,
  docker: dockerDriver,
  url: urlDriver,
};

export const defaultHome = () => homedir();
export { q };

/** Run an explicit add intent without falling back from attachment to installation. */
export async function runDeviceAdd(
  device: NetDevice,
  intent: "attach" | "provision",
  ctx: DriverContext,
): Promise<void> {
  const run = intent === "attach" ? drivers[device.kind].attach
    : device.kind === "url" ? undefined : drivers[device.kind].up;
  if (!run) throw Error(`${device.kind} does not support ${intent}`);
  await run(device, ctx);
}
