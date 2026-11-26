import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { NetDevice } from "./config.js";
import { desktopSecretPath, inspectDockerDevice } from "./docker-device.js";
import { fleetHome } from "./registry.js";
import { run } from "./ops.js";

const mounts = (id: string) => [
  [`meall-fleet-${id}-data`, "/var/lib/meall-fleet"],
  [`meall-fleet-${id}-work`, "/workspace"],
  [`meall-fleet-${id}-tuxee-state`, "/var/lib/tuxee"],
  [`meall-fleet-${id}-tuxee-root`, "/root"],
  [`meall-fleet-${id}-tuxee-init`, "/init"],
];
const identity = (device: NetDevice) => createHash("sha256").update(JSON.stringify([
  device.id, device.name, device.url, device.port, device.desktopPort, device.dockerBind,
])).digest("hex");
const intentPath = (id: string) => join(fleetHome(), "deletions", `${id}.json`);

/** Permanently purge a previously verified Fleet Docker device. An intent makes interrupted purges retryable. */
export async function deleteDockerDevice(device: NetDevice): Promise<void> {
  if (device.kind !== "docker" || device.dockerBind !== "127.0.0.1") throw Error("A loopback-managed Docker device is required.");
  const path = intentPath(device.id), expected = mounts(device.id);
  let intent: { version: 1; identity: string; containerId: string; volumes: string[] } | undefined;
  if (existsSync(path)) {
    try { intent = JSON.parse(readFileSync(path, "utf8")); } catch { throw Error("Docker deletion intent is invalid."); }
    if (intent?.version !== 1 || intent.identity !== identity(device) || !/^[a-f0-9]{64}$/.test(intent.containerId) ||
        JSON.stringify(intent.volumes) !== JSON.stringify(expected.map(([name]) => name))) throw Error("Docker deletion intent does not match this device.");
  }

  const owned = await inspectDockerDevice(device);
  if (!owned && !intent) throw Error("The matching Fleet Docker container is unavailable; refusing deletion.");
  if (owned && intent && owned.id !== intent.containerId) throw Error("A replacement Docker container is present; refusing deletion.");
  if (owned) {
    const inspect = await run("docker", ["container", "inspect", owned.id], { timeoutMs: 10000 });
    const [container] = JSON.parse(inspect.stdout);
    if ((container.Mounts ?? []).some((mount: { Type: string; Name?: string; Destination: string }) =>
      mount.Type === "volume" && !expected.some(([name, destination]) => name === mount.Name && destination === mount.Destination))) {
      throw Error("Unexpected Docker volumes are attached; refusing permanent deletion.");
    }
    const actual = (container.Mounts ?? []).filter((mount: { Type: string; Destination: string }) =>
      expected.some(([, destination]) => destination === mount.Destination));
    if (actual.length !== expected.length || expected.some(([name, destination]) =>
      !actual.some((mount: { Type: string; Name?: string; Destination: string }) => mount.Type === "volume" && mount.Name === name && mount.Destination === destination))) {
      throw Error("Docker volume ownership or mount destinations do not match the Fleet device.");
    }
    if (!intent) {
      intent = { version: 1, identity: identity(device), containerId: owned.id, volumes: expected.map(([name]) => name) };
      mkdirSync(join(fleetHome(), "deletions"), { recursive: true, mode: 0o700 });
      writeFileSync(path, `${JSON.stringify(intent)}\n`, { mode: 0o600, flag: "wx" });
    }
    if (owned.running) {
      if (owned.paused) await run("docker", ["unpause", owned.id], { timeoutMs: 15000 });
      await run("docker", ["stop", "--timeout", "30", owned.id], { timeoutMs: 40000 });
    }
    await run("docker", ["container", "rm", owned.id], { timeoutMs: 15000 });
  }
  const inventory = await run("docker", ["volume", "ls", "--format", "{{.Name}}"], { timeoutMs: 15000 });
  const present = new Set(inventory.stdout.split(/\r?\n/));
  for (const volume of intent!.volumes) {
    if (!present.has(volume)) continue;
    await run("docker", ["volume", "rm", volume], { timeoutMs: 15000 });
  }
  const secret = desktopSecretPath(device.id);
  if (existsSync(secret)) unlinkSync(secret);
}

export function finishDockerDeletion(id: string): void {
  const path = intentPath(id);
  if (existsSync(path)) unlinkSync(path);
}
