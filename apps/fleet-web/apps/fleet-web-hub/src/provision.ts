import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { isAbsolute, join, relative, resolve } from "node:path";
import { exeVms, runDeviceAdd } from "../../../../fleet-sdk/src/node/drivers.js";
import { inspectDockerDevice } from "../../../../fleet-sdk/src/node/docker-device.js";
import {
  readNetworkDocument,
  withNetworkMutation,
  writeNetworkDocument,
} from "../../../../fleet-sdk/src/node/config-file.js";
import { parseNetworkConfig, syncConfigToRegistry } from "../../../../fleet-sdk/src/node/config.js";
import { fleetHome, type NetworkRegistry } from "../../../../fleet-sdk/src/node/registry.js";
import type { DeviceMonitor } from "./monitor.js";

export type ProvisionInput = {
  id: string;
  kind: "docker" | "exe-dev";
  port: number;
  desktopPort?: number;
};
type State =
  | "queued"
  | "validating"
  | "building"
  | "starting"
  | "registering"
  | "complete"
  | "failed";
export type ProvisionRecord = {
  input: ProvisionInput;
  state: State;
  definitionSaved: boolean;
  message?: string;
};
const active = new Set<string>();
const location = (id: string) => join(fleetHome(), "device-operations", `${id}.json`);
export const desktopSecretPath = (id: string) =>
  join(fleetHome(), "desktop-secrets", `${id}.password`);

export function readProvision(id: string): ProvisionRecord | undefined {
  try {
    const state = JSON.parse(readFileSync(location(id), "utf8")) as ProvisionRecord;
    if (!active.has(id) && state.state !== "complete" && state.state !== "failed") {
      return {
        ...state,
        state: "failed",
        message:
          "Hub restarted during provisioning. Inspect the device definition and resources before retrying.",
      };
    }
    return state;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function checkPort(port: number) {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => {
    socket.once("error", () => reject(Error(`Loopback port ${port} is unavailable.`)));
    socket.listen(port, "127.0.0.1", () => socket.close(() => resolve()));
  });
}

export function submitProvision(
  operation: string,
  input: ProvisionInput,
  file: string,
  root: string,
  registry: NetworkRegistry,
  monitor: DeviceMonitor,
) {
  const existing = readProvision(operation);
  if (existing)
    return JSON.stringify(existing.input) === JSON.stringify(input) ? existing : undefined;
  const record: ProvisionRecord = { input, state: "queued", definitionSaved: false };
  const save = (state: State) => {
    record.state = state;
    const dest = location(operation);
    writeFileSync(`${dest}.tmp`, JSON.stringify(record), { mode: 0o600 });
    renameSync(`${dest}.tmp`, dest);
  };
  mkdirSync(join(fleetHome(), "device-operations"), { recursive: true, mode: 0o700 });
  save("queued");
  active.add(operation);
  setImmediate(
    () =>
      void job()
        .finally(() => active.delete(operation))
        .catch(() => undefined),
  );
  return record;
  async function job() {
    let failure = "Could not validate the device or access its provider.";
    try {
      await withNetworkMutation(file, async () => {
        save("validating");
        const { id, kind, port, desktopPort } = input;
        const doc = readNetworkDocument(file);
        if (Object.hasOwn(doc.devices!, id) || registry.get(id)) {
          failure = "Device ID already exists. Use a different ID or recover the existing device.";
          throw Error();
        }
        const entry =
          kind === "docker"
            ? {
                kind,
                port,
                desktop_port: desktopPort,
                docker_bind: "127.0.0.1",
                url: `http://127.0.0.1:${port}`,
                start_dirs: ["/workspace"],
              }
            : { kind, vm: id, port, service: "systemd", host: "0.0.0.0" };
        const next = { ...doc, devices: { ...doc.devices, [id]: entry } };
        const config = { ...parseNetworkConfig(JSON.stringify(next), file), root };
        const device = config.devices[id]!;
        let desktopPasswordFile: string | undefined;
        if (kind === "docker") {
          failure =
            "Docker access or container ownership could not be verified, or a container already exists.";
          if (await inspectDockerDevice(device)) throw Error();
          failure = "One or both requested Docker ports are already in use.";
          await checkPort(port);
          await checkPort(desktopPort!);
          const secretDir = relative(root, resolve(fleetHome(), "desktop-secrets"));
          if (!isAbsolute(secretDir) && secretDir !== ".." && !secretDir.startsWith("../")) {
            failure = "Fleet storage for desktop secrets must be outside the Docker build context.";
            throw Error();
          }
        } else {
          failure =
            "exe.dev access is unavailable or a VM already exists. Configure non-interactive SSH first.";
          if ((await exeVms()).includes(id)) throw Error();
        }
        failure = "Could not save the device definition.";
        writeNetworkDocument(file, next);
        record.definitionSaved = true;
        save("starting");
        failure =
          "Provisioning failed after saving the definition. Resources may remain; inspect them before using Fleet CLI recovery or cleanup.";
        if (kind === "docker") {
          mkdirSync(join(fleetHome(), "desktop-secrets"), { recursive: true, mode: 0o700 });
          desktopPasswordFile = resolve(desktopSecretPath(id));
          writeFileSync(desktopPasswordFile, randomBytes(24).toString("base64url"), {
            mode: 0o600,
            flag: "wx",
          });
        }
        syncConfigToRegistry(config, registry);
        await runDeviceAdd(device, "provision", {
          config,
          registry,
          args: [],
          freshOnly: true,
          desktopPasswordFile,
          log(line) {
            if (line.startsWith("build ")) save("building");
            else if (line.startsWith("start ") || line.startsWith("create ")) save("starting");
            else if (line.startsWith("register ") || line.startsWith("up ")) save("registering");
          },
        });
        monitor.check(id);
        save("complete");
      });
    } catch (error) {
      record.message =
        (error as NodeJS.ErrnoException).code === "NETWORK_BUSY"
          ? "Another Fleet network change is in progress. Retry with a new operation ID."
          : failure;
      save("failed");
    }
  }
}
