// Fleet TUI: a terminal client for one Durable Agent Network device.
//   fleet-tui <device>[:<session>[:<agent>]]        device from network.sqlite (seeded from fleet-network.yaml)
//   fleet-tui --url <url> --token <token> [--save <id>]
//   fleet-tui mac-mini --new triage                 create a session and attach
import { parseArgs } from "node:util";
import { DpiClient } from "../../fleet-sdk/src/client.ts";
import { isDpiError } from "../../fleet-sdk/src/errors.ts";
import { NetworkRegistry } from "../../fleet-sdk/src/node/registry.ts";
import { syncConfigToRegistry, tryLoadNetworkConfig } from "../../fleet-sdk/src/node/config.ts";
import { App, type DeviceRef } from "./app.ts";

const USAGE = `usage: fleet-tui <device>[:<session>[:<agent>]] [options]
       fleet-tui --url <url> --token <token> [--save <id>]

  -s, --session <ref>   session id or name (else a picker opens)
  -a, --agent <ref>     agent id, "main" or name (default: the session's root agent)
  --new <name>          create a session on the device and attach
  --cwd <dir>           working directory on the device for --new (absolute, or relative to its first start dir)
  --model <id>          model for --new (default: the device's default)
  --url, --token        connect to any Fleet backend directly (also FLEET_URL, FLEET_TOKEN)
  --save <id>           store a --url device in the Fleet network registry`;

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: "string" },
    token: { type: "string" },
    save: { type: "string" },
    session: { type: "string", short: "s" },
    agent: { type: "string", short: "a" },
    new: { type: "string" },
    cwd: { type: "string" },
    model: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});
if (values.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}

const registry = new NetworkRegistry();
const config = tryLoadNetworkConfig(process.env.INIT_CWD ?? process.cwd());
if (config) syncConfigToRegistry(config, registry);

const url = values.url ?? process.env.FLEET_URL;
const requestedRef = positionals[0] ?? (url ? "" : (process.env.FLEET_DEVICE ?? ""));
const startupDevicePicker = !url && !requestedRef;
const deviceRef = requestedRef || (startupDevicePicker ? registry.list()[0]?.id ?? "" : "");
const [deviceId, sessionRef = values.session, agentRef = values.agent] = deviceRef.split(":");

let device: DeviceRef;
if (url) {
  const token = values.token ?? process.env.FLEET_TOKEN ?? "";
  if (!token) fail("--url needs --token (or FLEET_TOKEN)");
  device = { id: values.save ?? "adhoc", name: values.save ?? new URL(url).host, url: url.replace(/\/+$/, ""), token };
} else {
  const known = registry.list().map((d) => d.id);
  if (!deviceId) fail(`${USAGE}\n\nNo saved devices. Add a device to fleet-network.yaml first.`);
  const row = registry.get(deviceId);
  if (!row) fail(`Unknown device "${deviceId}". Known: ${known.join(", ") || "none (add one to fleet-network.yaml)"}`);
  if (!row.token) fail(`No token for ${row.id}. Run: npm --prefix apps/fleet-sdk run net -- register ${row.id}`);
  device = { id: row.id, name: row.name, url: row.url, token: row.token };
}

const client = new DpiClient(device.url, device.token);
const info = await client.device({ timeoutMs: 8000 }).catch((e: unknown) =>
  fail(
    isDpiError(e) && e.code === "unauthorized"
      ? `${device.id}: token rejected by ${device.url}`
      : `${device.id} is offline at ${device.url} (${(e as Error).message})`,
  ),
);
if (values.save && url)
  registry.upsert({ id: values.save, name: values.save, url: device.url, kind: "url", source: "ui", token: device.token });

let session = sessionRef;
if (values.new) {
  const cwd = values.cwd ?? (await client.dirs("")).dirs[0]?.path;
  if (!cwd) fail(`${device.id} has no start dirs; pass --cwd`);
  const modelId = values.model ?? info.defaultModel;
  const model = info.models.find((m) => m.id === modelId);
  if (!model) fail(`Unknown model ${modelId}. Available: ${info.models.map((m) => m.id).join(", ")}`);
  const created = await client
    .createSession({ name: values.new, cwd, model: { provider: model.provider, modelId: model.id } })
    .catch((e: Error) => fail(`Could not create the session: ${e.message}`));
  session = created.id;
}

const app = new App(device, client, info, registry);
await app.open(session, agentRef, startupDevicePicker);
