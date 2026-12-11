import { basename } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Express, RequestHandler } from "express";
import {
  detachNetworkDevice,
  networkConfigParseMessage,
  readNetworkDocument,
  withNetworkMutation,
  writeNetworkDocument,
} from "../../../../fleet-sdk/src/node/config-file.js";
import { parseNetworkConfig } from "../../../../fleet-sdk/src/node/config.js";
import { DEVICE_ID, type NetworkRegistry } from "../../../../fleet-sdk/src/node/registry.js";
import { normalizeDeviceIcon } from "../../../../fleet-sdk/src/icons.js";
import type { DeviceMonitor } from "./monitor.js";

import {
  desktopSecretPath,
  inspectDockerDevice,
  readRunningDockerToken,
  setDockerPaused,
} from "../../../../fleet-sdk/src/node/docker-device.js";
import {
  deleteDockerDevice,
  finishDockerDeletion,
} from "../../../../fleet-sdk/src/node/docker-delete.js";

import { readProvision, submitProvision } from "./provision.js";
const validPort = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65535;
const validOperation = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);

const NETWORK_BUSY = { status: 409, message: "Another Fleet network change is in progress." } as const;

/**
 * Operator-facing failure for a network-management mutation (#144).
 * Maps YAML parse failures of the config file to an actionable message naming the
 * file and the YAML problem, keeps NETWORK_BUSY as a 409, and always logs the real
 * cause (message and config path) for unknown failures that stay generic.
 */
function networkMutationFailure(
  error: unknown,
  file: string,
  fallback: { status: number; message: string },
): { status: number; message: string } {
  if ((error as NodeJS.ErrnoException).code === "NETWORK_BUSY") return NETWORK_BUSY;
  const name = basename(file);
  const parseMessage = networkConfigParseMessage(error);
  if (parseMessage)
    return {
      status: fallback.status,
      message: `${name} could not be parsed: ${parseMessage.trimEnd()} Fix the file and retry.`,
    };
  console.error(
    `${fallback.message} (config: ${resolve(file)})`,
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  return fallback;
}

async function verifyCore(endpoint: string | URL, token: string): Promise<string> {
  const response = await fetch(new URL("/v1/device", endpoint), {
    headers: { authorization: `Bearer ${token}` },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("Core rejected verification");
  const info = await response.json();
  if (
    info?.apiVersion !== 1 ||
    typeof info.uid !== "string" ||
    !info.uid ||
    !Array.isArray(info.models)
  )
    throw Error("Invalid core response");
  return info.uid;
}

export function managedDocker(file: string, id: string) {
  const config = parseNetworkConfig(JSON.stringify(readNetworkDocument(file)), file);
  const device = config.devices[id];
  return device?.kind === "docker" && device.dockerBind === "127.0.0.1" ? device : undefined;
}

export async function dockerIsPaused(file: string, id: string) {
  const device = managedDocker(file, id);
  return device ? (await inspectDockerDevice(device))?.paused === true : false;
}

const loopbackHost = (host: string) => {
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  const unwrapped = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (isIP(unwrapped) === 4) return unwrapped.startsWith("127.");
  return unwrapped === "::1";
};

const loopbackAddress = (address: string | undefined) => {
  if (!address) return false;
  const normalized = address.startsWith("::ffff:") ? address.slice(7) : address;
  return loopbackHost(normalized);
};

const requestUsesLoopbackHost = (host: string | undefined) => {
  if (!host) return false;
  try {
    const parsed = new URL(`http://${host}`);
    return (
      !parsed.username &&
      !parsed.password &&
      parsed.pathname === "/" &&
      !parsed.search &&
      !parsed.hash &&
      loopbackHost(parsed.hostname)
    );
  } catch {
    return false;
  }
};

export interface OperatorAuthorization {
  key: string;
  enabled: boolean;
  authorize: RequestHandler;
}

/**
 * Local operator authorization: a 64-hex Bearer key, served only over loopback
 * (host and socket address), to the local operator UI. Shared by device
 * management (#70) and push subscription endpoints (#95).
 */
export function operatorAuthorization(
  host: string,
  env: NodeJS.ProcessEnv = process.env,
): OperatorAuthorization {
  const configuredKey = env.FLEET_HUB_OPERATOR_KEY;
  const validConfiguredKey = configuredKey === undefined || /^[a-f0-9]{64}$/.test(configuredKey);
  const key = configuredKey === undefined ? randomBytes(32).toString("hex") : configuredKey;
  const enabled = loopbackHost(host) && validConfiguredKey;
  const authorize: RequestHandler = (req, res, next) => {
    const credential = req.get("authorization") ?? "";
    if (
      !enabled ||
      !loopbackAddress(req.socket.remoteAddress) ||
      !requestUsesLoopbackHost(req.get("host")) ||
      req.get("origin") !== `http://${req.get("host")}` ||
      credential.length !== 71 ||
      !/^Bearer [a-f0-9]{64}$/.test(credential) ||
      !timingSafeEqual(Buffer.from(credential.slice(7)), Buffer.from(key))
    ) {
      res.status(403).json({ error: { message: "Local operator authorization required." } });
      return;
    }
    next();
  };
  return { key, enabled, authorize };
}

export function mountManagement(
  app: Express,
  file: string,
  host: string,
  registry: NetworkRegistry,
  monitor: DeviceMonitor,
  root: string,
  authorization: OperatorAuthorization = operatorAuthorization(host),
) {
  const { enabled, key, authorize } = authorization;
  const path = "/api/network/management";
  app.get(path, (req, res) => {
    res.set("cache-control", "no-store");
    const localRequest =
      enabled &&
      loopbackAddress(req.socket.remoteAddress) &&
      requestUsesLoopbackHost(req.get("host"));
    res.json(localRequest ? { enabled, operatorKey: key } : { enabled: false });
  });
  app.post(`${path}/attach-url`, authorize, async (req, res) => {
    const fail = (status: number, message: string) =>
      res.status(status).json({ error: { message } });
    const { id, url, token, icon } = req.body ?? {};
    if (
      typeof id !== "string" ||
      !DEVICE_ID.test(id) ||
      typeof url !== "string" ||
      typeof token !== "string" ||
      !/^fleet_[A-Za-z0-9_-]{43}$/.test(token)
    ) {
      return fail(400, "A valid device ID, endpoint, and Fleet token are required.");
    }
    let endpoint: URL;
    try {
      endpoint = new URL(url);
      if (
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash ||
        endpoint.pathname !== "/" ||
        (endpoint.protocol !== "https:" && endpoint.protocol !== "http:")
      )
        throw Error();
    } catch {
      return fail(400, "Use an HTTP or HTTPS origin, without credentials or a path.");
    }
    let iconValue: string | null;
    try {
      iconValue = normalizeDeviceIcon(icon);
    } catch {
      return fail(400, "Unknown icon. Choose one of the supported device icons.");
    }
    let uid: string;
    try {
      uid = await verifyCore(endpoint, token);
    } catch {
      return fail(422, "Fleet core verification failed. Check the endpoint and token.");
    }
    let saved = false;
    try {
      return await withNetworkMutation(file, () => {
        const doc = readNetworkDocument(file);
        if (Object.hasOwn(doc.devices!, id) || registry.get(id))
          return fail(409, "Device ID already exists.");
        const next = {
          ...doc,
          devices: {
            ...doc.devices,
            [id]: { kind: "url", url: endpoint.origin, ...(iconValue ? { icon: iconValue } : {}) },
          },
        };
        const config = parseNetworkConfig(JSON.stringify(next), file);
        writeNetworkDocument(file, next);
        saved = true;
        const device = config.devices[id]!;
        registry.upsert({
          id,
          name: device.name,
          kind: "url",
          url: device.url,
          source: "config",
          icon: iconValue,
          token,
        });
        registry.learnUid(id, uid);
        monitor.check(id);
        return res.status(201).json({ id });
      });
    } catch (error) {
      const failure = networkMutationFailure(error, file, {
        status: 500,
        message: saved
          ? "Definition saved, but registration failed. Recover it with Fleet CLI."
          : "Could not save the network definition.",
      });
      return fail(failure.status, failure.message);
    }
  });
  app.post(`${path}/detach`, authorize, async (req, res) => {
    const { id } = req.body ?? {};
    const fail = (status: number, message: string) =>
      res.status(status).json({ error: { message } });
    if (typeof id !== "string" || !DEVICE_ID.test(id))
      return fail(400, "A valid device ID is required.");
    try {
      await withNetworkMutation(file, () => {
        detachNetworkDevice(file, registry, id);
        monitor.forget(id);
      });
      return res.json({ id });
    } catch (error) {
      const failure = networkMutationFailure(error, file, {
        status: 500,
        message: "Could not complete detachment. Retry detaching the device.",
      });
      return fail(failure.status, failure.message);
    }
  });
  /** Minimal per-device metadata edit (#127): set or clear an attached device's icon. */
  app.post(`${path}/device-icon`, authorize, async (req, res) => {
    const { id, icon } = req.body ?? {};
    const fail = (status: number, message: string) =>
      res.status(status).json({ error: { message } });
    if (typeof id !== "string" || !DEVICE_ID.test(id))
      return fail(400, "A valid device ID is required.");
    let iconValue: string | null;
    try {
      iconValue = normalizeDeviceIcon(icon);
    } catch {
      return fail(400, "Unknown icon. Choose one of the supported device icons.");
    }
    try {
      await withNetworkMutation(file, () => {
        const row = registry.get(id);
        if (!row) return fail(404, "Device not found.");
        if (row.source === "config") {
          const doc = readNetworkDocument(file);
          const entry = (doc.devices ??= {})[id];
          if (entry && typeof entry === "object") {
            const record = entry as Record<string, unknown>;
            if (iconValue) record.icon = iconValue;
            else delete record.icon;
            const config = parseNetworkConfig(JSON.stringify(doc), file);
            writeNetworkDocument(file, doc);
            const device = config.devices[id]!;
            registry.upsert({
              id,
              name: device.name,
              kind: device.kind,
              url: device.url,
              source: "config",
              icon: iconValue,
            });
          } else registry.setIcon(id, iconValue);
        } else {
          registry.upsert({
            id,
            name: row.name,
            kind: row.kind,
            url: row.url,
            source: "ui",
            icon: iconValue,
          });
        }
        monitor.check(id);
        return res.json({ id, icon: iconValue });
      });
    } catch (error) {
      const failure = networkMutationFailure(error, file, {
        status: 500,
        message: "Could not save the device icon.",
      });
      return fail(failure.status, failure.message);
    }
  });
  app.post(`${path}/docker-power`, authorize, async (req, res) => {
    const { id, paused } = req.body ?? {};
    const fail = (status: number, message: string) =>
      res.status(status).json({ error: { message } });
    if (typeof id !== "string" || !DEVICE_ID.test(id) || typeof paused !== "boolean")
      return fail(400, "Invalid Docker power request.");
    try {
      return await withNetworkMutation(file, async () => {
        const device = managedDocker(file, id);
        const row = registry.get(id);
        if (!device || row?.kind !== "docker" || row.url !== device.url)
          return fail(422, "Pause and resume require a registered loopback Fleet Docker device.");
        await setDockerPaused(device, paused);
        monitor.check(id);
        return res.json({ id, paused });
      });
    } catch (error) {
      const failure = networkMutationFailure(error, file, {
        status: 422,
        message:
          "Could not change Docker state. Check Docker access and matching container ownership and ports.",
      });
      return fail(failure.status, failure.message);
    }
  });
  app.post(`${path}/attach-docker`, authorize, async (req, res) => {
    const { id, port, desktopPort, icon } = req.body ?? {};
    const fail = (status: number, message: string) =>
      res.status(status).json({ error: { message } });
    const validPort = (value: unknown) =>
      typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65535;
    if (
      typeof id !== "string" ||
      !DEVICE_ID.test(id) ||
      !validPort(port) ||
      !validPort(desktopPort) ||
      port === desktopPort
    )
      return fail(400, "A valid ID and distinct API and desktop ports are required.");
    let iconValue: string | null;
    try {
      iconValue = normalizeDeviceIcon(icon);
    } catch {
      return fail(400, "Unknown icon. Choose one of the supported device icons.");
    }
    let saved = false;
    try {
      return await withNetworkMutation(file, async () => {
        const doc = readNetworkDocument(file);
        if (Object.hasOwn(doc.devices!, id) || registry.get(id))
          return fail(409, "Device ID already exists.");
        const next = {
          ...doc,
          devices: {
            ...doc.devices,
            [id]: {
              kind: "docker",
              port,
              desktop_port: desktopPort,
              docker_bind: "127.0.0.1",
              url: `http://127.0.0.1:${port}`,
              start_dirs: ["/workspace"],
              ...(iconValue ? { icon: iconValue } : {}),
            },
          },
        };
        const config = parseNetworkConfig(JSON.stringify(next), file);
        const device = config.devices[id]!;
        const token = await readRunningDockerToken(device);
        const uid = await verifyCore(device.url, token);
        writeNetworkDocument(file, next);
        saved = true;
        registry.upsert({
          id,
          name: device.name,
          kind: "docker",
          url: device.url,
          source: "config",
          icon: iconValue,
          token,
        });
        registry.learnUid(id, uid);
        monitor.check(id);
        return res.status(201).json({ id });
      });
    } catch (error) {
      const failure = networkMutationFailure(error, file, {
        status: saved ? 500 : 422,
        message: saved
          ? "Definition saved but registration failed. Recover with the Fleet CLI."
          : "Could not attach. Check Docker access, container ownership, running state, and both published ports.",
      });
      return fail(failure.status, failure.message);
    }
  });
  app.post(`${path}/provision`, authorize, (req, res) => {
    const { operation, id, kind, port, desktopPort, icon } = req.body ?? {};
    if (
      !validOperation(operation) ||
      typeof id !== "string" ||
      !DEVICE_ID.test(id) ||
      (port !== undefined && !validPort(port)) ||
      (kind !== "docker" && kind !== "exe-dev") ||
      (kind === "docker" &&
        desktopPort !== undefined &&
        (!validPort(desktopPort) || desktopPort === port))
    )
      return res.status(400).json({ error: { message: "Invalid provision request." } });
    let iconValue: string | null;
    try {
      iconValue = normalizeDeviceIcon(icon);
    } catch {
      return res
        .status(400)
        .json({ error: { message: "Unknown icon. Choose one of the supported device icons." } });
    }
    try {
      const status = submitProvision(
        operation,
        { id, kind, port, icon: iconValue, ...(kind === "docker" ? { desktopPort } : {}) },
        file,
        root,
        registry,
        monitor,
      );
      if (!status)
        return res.status(409).json({ error: { message: "Operation ID already used." } });
      return res.status(202).json(status);
    } catch (error) {
      const failure = networkMutationFailure(error, file, {
        status: 500,
        message: "Could not record provisioning operation.",
      });
      return res.status(failure.status).json({ error: { message: failure.message } });
    }
  });
  app.post(`${path}/provision-status`, authorize, (req, res) => {
    const { operation } = req.body ?? {};
    res.set("Cache-Control", "no-store");
    try {
      const status = validOperation(operation) ? readProvision(operation) : undefined;
      if (status) return res.json(status);
      return res.status(404).json({ error: { message: "Operation not found." } });
    } catch (error) {
      console.error(`Could not read provisioning status (config: ${resolve(file)}).`, error);
      return res.status(500).json({ error: { message: "Could not read provisioning status." } });
    }
  });
  app.post(`${path}/docker-delete`, authorize, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { id, confirmation } = req.body ?? {};
    if (typeof id !== "string" || !DEVICE_ID.test(id) || confirmation !== id)
      return res.status(400).json({ error: { message: "Device ID confirmation does not match." } });
    try {
      await withNetworkMutation(file, async () => {
        const device = managedDocker(file, id);
        const row = registry.get(id);
        if (!device || row?.kind !== "docker" || row.url !== device.url)
          throw Error("The registered loopback Docker device does not match.");
        await deleteDockerDevice(device);
        detachNetworkDevice(file, registry, id);
        monitor.forget(id);
        finishDockerDeletion(id);
      });
      return res.json({ id });
    } catch (cause) {
      const name = basename(file);
      const parseMessage = networkConfigParseMessage(cause);
      const detail = parseMessage
        ? `${name} could not be parsed: ${parseMessage.trimEnd()} Fix the file and retry.`
        : cause instanceof Error
          ? cause.message.slice(0, 1200)
          : "Unknown cleanup failure.";
      console.error(
        `Deletion incomplete (config: ${resolve(file)}).`,
        cause instanceof Error ? (cause.stack ?? cause.message) : cause,
      );
      return res
        .status(409)
        .json({ error: { message: `Deletion incomplete: ${detail} Refresh before retrying.` } });
    }
  });
  app.post(`${path}/desktop`, authorize, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { id, reveal } = req.body ?? {};
    if (typeof id !== "string" || !DEVICE_ID.test(id) || typeof reveal !== "boolean") {
      return res.status(400).json({ error: { message: "Invalid desktop request." } });
    }
    try {
      const device = managedDocker(file, id);
      const row = registry.get(id);
      if (!device || row?.kind !== "docker" || row.url !== device.url) throw Error();
      const container = await inspectDockerDevice(device);
      if (!container?.running || container.paused) throw Error();
      const secret = resolve(desktopSecretPath(id));
      if (reveal) {
        if (container.secretSource !== secret) throw Error();
        const password = readFileSync(secret, "utf8");
        if (!/^[A-Za-z0-9_-]{32}$/.test(password)) throw Error();
        return res.json({ password });
      }
      const url = `http://127.0.0.1:${device.desktopPort}`;
      const response = await fetch(url, {
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.timeout(3000),
      });
      if (response.status >= 500) throw Error();
      return res.json({ url, passwordAvailable: container.secretSource === secret });
    } catch {
      return res.status(404).json({
        error: {
          message: reveal
            ? "Password unavailable."
            : "Desktop unavailable. Check the local Docker container and desktop port.",
        },
      });
    }
  });
}
