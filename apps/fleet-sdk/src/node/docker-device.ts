import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fleetHome } from "./registry.js";
import { run } from "./ops.js";
import type { NetDevice } from "./config.js";

export const desktopSecretPath = (id: string) => join(fleetHome(), "desktop-secrets", `${id}.password`);
export const dockerContainer = (id: string) => `meall-fleet-${id}`;

/** Reuse a hub-owned desktop secret whenever a managed Docker container is created again. */
export function desktopPasswordMount(id: string, explicit?: string) {
  const source = explicit ? resolve(explicit) : resolve(desktopSecretPath(id));
  if (!explicit && !existsSync(source)) return [];
  return [
    "--mount", `type=bind,src=${source},dst=/run/fleet-desktop-password,readonly`,
    "--env", "ROOT_PASSWORD_FILE=/run/fleet-desktop-password",
  ];
}

export async function inspectDockerDevice(device: NetDevice) {
  const name = dockerContainer(device.id);
  const inspect = await run("docker", ["container", "inspect", name], { allowFail: true, timeoutMs: 10000 });
  if (inspect.code !== 0) {
    const list = await run("docker", ["container", "ls", "--all", "--format", "{{.Names}}"], { allowFail: true, timeoutMs: 10000 });
    if (list.code !== 0) throw Error("Docker is unavailable to the hub user.");
    if (list.stdout.split(/\r?\n/).includes(name)) throw Error("Docker container could not be inspected.");
    return undefined;
  }
  const [container] = JSON.parse(inspect.stdout);
  const matches = (port: string, hostPort: number | undefined) => {
    const bindings = container.NetworkSettings?.Ports?.[port] ?? container.HostConfig?.PortBindings?.[port];
    return !!hostPort && Array.isArray(bindings) && bindings.length === 1 &&
      bindings[0].HostIp === "127.0.0.1" && bindings[0].HostPort === String(hostPort);
  };
  if (container.Name !== `/${name}` || container.Config?.Labels?.["meall.fleet.device"] !== device.id ||
      !matches("4780/tcp", device.port) || !matches("80/tcp", device.desktopPort)) {
    throw Error("Docker container ownership or loopback port mappings do not match the device.");
  }
  const secretSource = (container.Mounts ?? []).find((mount: { Type: string; Destination: string; RW: boolean }) =>
    mount.Type === "bind" && mount.Destination === "/run/fleet-desktop-password" && mount.RW === false)?.Source;
  return { id: String(container.Id), secretSource, running: container.State?.Running === true, paused: container.State?.Paused === true };
}

export async function setDockerPaused(device: NetDevice, paused: boolean) {
  const container = await inspectDockerDevice(device);
  if (!container?.running) throw Error("A running, matching Fleet Docker container is required.");
  if (container.paused === paused) return;
  const result = await run("docker", [paused ? "pause" : "unpause", container.id], { allowFail: true, timeoutMs: 15000 });
  if (result.code !== 0) throw Error(paused ? "Docker pause failed." : "Docker resume failed.");
}

export async function readRunningDockerToken(device: NetDevice) {
  const container = await inspectDockerDevice(device);
  if (!container?.running || container.paused) throw Error("A running, unpaused matching Fleet Docker container is required.");
  const result = await run("docker", ["exec", container.id, "sh", "-c", "sed -n 's/^FLEET_TOKEN=//p' /var/lib/meall-fleet/backend.env"], { allowFail: true, timeoutMs: 10000 });
  const token = result.stdout.trim();
  if (result.code !== 0 || !/^fleet_[A-Za-z0-9_-]{43}$/.test(token)) throw Error("The managed container does not have a usable Fleet token.");
  return token;
}
