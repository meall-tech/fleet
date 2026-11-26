import { timingSafeEqual } from "node:crypto";
import type { Express, RequestHandler } from "express";
import {
  detachNetworkDevice,
  readNetworkDocument,
  withNetworkMutation,
  writeNetworkDocument,
} from "../../../../fleet-sdk/src/node/config-file.js";
import { parseNetworkConfig } from "../../../../fleet-sdk/src/node/config.js";
import { DEVICE_ID, type NetworkRegistry } from "../../../../fleet-sdk/src/node/registry.js";
import type { DeviceMonitor } from "./monitor.js";

export function mountManagement(
  app: Express,
  file: string,
  host: string,
  registry: NetworkRegistry,
  monitor: DeviceMonitor,
) {
  const key = process.env.FLEET_HUB_OPERATOR_KEY;
  const enabled = host === "127.0.0.1" && !!key && /^[a-f0-9]{64}$/.test(key);
  const path = "/api/network/management";
  app.get(path, (_req, res) => res.json({ enabled }));
  const authorize: RequestHandler = (req, res, next) => {
    const credential = req.get("authorization") ?? "";
    if (
      !enabled ||
      req.socket.remoteAddress !== "127.0.0.1" ||
      req.get("origin") !== `http://${req.get("host")}` ||
      credential.length !== 71 ||
      !/^Bearer [a-f0-9]{64}$/.test(credential) ||
      !timingSafeEqual(Buffer.from(credential.slice(7)), Buffer.from(key!))
    ) {
      res.status(403).json({ error: { message: "Local operator authorization required." } });
      return;
    }
    next();
  };
  app.post(`${path}/attach-url`, authorize, async (req, res) => {
    const fail = (status: number, message: string) =>
      res.status(status).json({ error: { message } });
    const { id, url, token } = req.body ?? {};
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
        (endpoint.protocol !== "https:" &&
          !(endpoint.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(endpoint.hostname)))
      )
        throw Error();
    } catch {
      return fail(
        400,
        "Use an HTTPS origin or a loopback HTTP origin, without credentials or a path.",
      );
    }
    let uid: string;
    try {
      const response = await fetch(new URL("/v1/device", endpoint), {
        headers: { authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw Error();
      const info = await response.json();
      if (
        info?.apiVersion !== 1 ||
        typeof info?.uid !== "string" ||
        !info.uid ||
        !Array.isArray(info.models)
      )
        throw Error();
      uid = info.uid;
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
          devices: { ...doc.devices, [id]: { kind: "url", url: endpoint.origin } },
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
          token,
        });
        registry.learnUid(id, uid);
        monitor.check(id);
        return res.status(201).json({ id });
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "NETWORK_BUSY")
        return fail(409, "Another Fleet network change is in progress.");
      return fail(
        500,
        saved
          ? "Definition saved, but registration failed. Recover it with Fleet CLI."
          : "Could not save the network definition.",
      );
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
      if ((error as NodeJS.ErrnoException).code === "NETWORK_BUSY")
        return fail(409, "Another Fleet network change is in progress.");
      return fail(500, "Could not complete detachment. Retry detaching the device.");
    }
  });
}
