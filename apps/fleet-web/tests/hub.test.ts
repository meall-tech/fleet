import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  bootServer,
  freePort,
  newToken,
  tempStore,
  until,
  faux,
  delay,
} from "../../fleet-backend/tests/helpers.js";
import { readSse } from "../../fleet-sdk/src/sse.js";
import { NetworkRegistry } from "../../fleet-sdk/src/node/registry.js";
import type { MuxFrame, NetworkDevice } from "../../fleet-sdk/src/api.js";
import { parseNetworkConfig, syncConfigToRegistry } from "../../fleet-sdk/src/node/config.js";
import { drivers } from "../../fleet-sdk/src/node/drivers.js";
import { submitProvision, readProvision } from "../apps/fleet-web-hub/src/provision.js";
import type { DeviceMonitor } from "../apps/fleet-web-hub/src/monitor.js";

async function bootHub(home: string, networkFile: string, env: Record<string, string>) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = "";
  const child: ChildProcess = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      resolve(import.meta.dirname, "../apps/fleet-web-hub/src/main.ts"),
      "--port",
      String(port),
    ],
    {
      env: {
        ...process.env,
        FLEET_HUB_HOST: "127.0.0.1",
        FLEET_HUB_OPERATOR_KEY: undefined,
        FLEET_HUB_APP_DIR: undefined,
        FLEET_CHECKOUT_ROOT: undefined,
        ...env,
        FLEET_HOME: home,
        FLEET_NETWORK_FILE: networkFile,
        NODE_NO_WARNINGS: "1",
      },
      cwd: resolve(import.meta.dirname, ".."),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", (x) => (output += x));
  child.stderr?.on("data", (x) => (output += x));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/api/network`)).ok) break;
    } catch {}
    await delay(100);
  }
  return {
    base,
    output: () => output,
    stop: async () => {
      if (child.exitCode === null) {
        const exited = once(child, "exit");
        child.kill("SIGTERM");
        await exited;
      }
    },
  };
}

const json = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

test("hub: registry from YAML, monitoring, token-injecting proxy, guard, mux, offline and mismatch", async () => {
  const t = await tempStore();
  const tokenA = newToken();
  const tokenB = newToken();
  const a = await bootServer({
    home: join(t.root, "a"),
    startDirs: t.work,
    token: tokenA,
    name: "box-a",
  });
  let b = await bootServer({
    home: join(t.root, "b"),
    startDirs: t.work,
    token: tokenB,
    name: "box-b",
  });
  const hubHome = join(t.root, "hub");
  mkdirSync(hubHome, { recursive: true });
  const networkFile = join(t.root, "fleet-network.yaml");
  writeFileSync(
    networkFile,
    `devices:\n  box-a:\n    kind: url\n    url: ${a.base}\n    token_env: TOKEN_A\n  box-b:\n    kind: url\n    url: ${b.base}\n    token_env: TOKEN_B\n`,
  );
  const hub = await bootHub(hubHome, networkFile, { TOKEN_A: tokenA, TOKEN_B: tokenB });
  const network = async () =>
    ((await (await fetch(`${hub.base}/api/network`)).json()) as { devices: NetworkDevice[] })
      .devices;
  const status = async (id: string) => (await network()).find((d) => d.id === id)?.status;
  try {
    // #193: the hub serves the single Fleet release version on /healthz, and the
    // device payload each core reports carries the same value through /api/network.
    const hubHealth = await (await fetch(`${hub.base}/healthz`)).json();
    assert.equal(hubHealth.ok, true);
    assert.match(hubHealth.version, /^\d+\.\d+\.\d+$/);
    await until(
      async () => (await status("box-a")) === "online" && (await status("box-b")) === "online",
      15000,
      "both online",
    );
    const onlineInfo = (await network()).find((d) => d.id === "box-a")?.info;
    assert.equal(onlineInfo?.fleetVersion, hubHealth.version, "hub version and core version share one source");
    const all = await (await fetch(`${hub.base}/api/network`)).text();
    assert.equal(
      all.includes(tokenA) || all.includes(tokenB),
      false,
      "tokens never reach the browser",
    );

    // Proxy: browser requests carry no token; the hub injects it.
    const info = await (await fetch(`${hub.base}/api/devices/box-a/v1/device`)).json();
    assert.equal(info.name, "box-a");
    const created = await fetch(
      `${hub.base}/api/devices/box-a/v1/sessions`,
      json({ name: "Via hub", cwd: t.work, model: faux }),
    );
    assert.equal(created.status, 201);
    const session = await created.json();
    assert.equal(
      (await fetch(`${hub.base}/api/devices/box-a/v1/sessions/${session.id}/agents/main/events`))
        .status,
      400,
      "streams only via mux",
    );


    // Pack lifecycle writes require JSON, including the empty-body deactivate operation.
    const noJsonPackWrite = await fetch(`${hub.base}/api/devices/box-a/v1/packs/not-installed/deactivate`, {
      method: "POST",
    });
    assert.equal(noJsonPackWrite.status, 415);
    const jsonPackWrite = await fetch(
      `${hub.base}/api/devices/box-a/v1/packs/not-installed/deactivate`,
      json({}),
    );
    assert.equal(jsonPackWrite.status, 404);
    assert.equal((await jsonPackWrite.json()).error.code, "not_found");
    // Guard.
    const { request } = await import("node:http");
    const evil = await new Promise<number>((done) => {
      const u = new URL(`${hub.base}/api/network`);
      request(
        { host: u.hostname, port: u.port, path: u.pathname, headers: { host: "evil.test" } },
        (r) => (r.resume(), done(r.statusCode ?? 0)),
      ).end();
    });
    assert.equal(evil, 421, "DNS-rebinding Host rejected");
    assert.equal(
      (
        await fetch(`${hub.base}/api/ui-state/x`, {
          method: "PUT",
          body: "{}",
          headers: { "content-type": "application/json", origin: "http://evil.test" },
        })
      ).status,
      403,
    );
    assert.equal(
      (await fetch(`${hub.base}/api/ui-state/x`, { method: "PUT", body: "id=x" })).status,
      415,
    );

    // Devices are configured outside the UI: the hub has no device write routes. A wrong token in
    // registry → unauthorized; registering with fleet-sdk fixes the registry, then check brings it online.
    assert.equal(
      (await fetch(`${hub.base}/api/devices`, json({ id: "x", url: "http://x" }))).status,
      404,
    );
    const registry = new NetworkRegistry(join(hubHome, "network.sqlite"));
    registry.setToken("box-b", "x".repeat(40));
    await fetch(`${hub.base}/api/devices/box-b/check`, json({}));
    await until(async () => (await status("box-b")) === "unauthorized", 8000, "box-b unauthorized");
    registry.setToken("box-b", tokenB);
    assert.equal(
      (await (await fetch(`${hub.base}/api/devices/box-b/check`, json({}))).json()).status,
      "online",
    );

    // Mux: one browser stream carries network + device + agent frames; subscription changes close upstreams.
    const stop = new AbortController();
    const res = await fetch(`${hub.base}/api/stream`, { signal: stop.signal });
    const frames: MuxFrame[] = [];
    let streamId = "";
    void (async () => {
      for await (const m of readSse(res.body!)) {
        const frame = JSON.parse(m.data) as MuxFrame;
        frames.push(frame);
        if (frame.frame.type === "stream") streamId = frame.frame.streamId;
      }
    })().catch(() => {});
    await until(async () => !!streamId, 5000, "stream id");
    const subs = [
      "box-a/device",
      `box-a/agent/${session.id}/main?docs=demo.job-runs`,
      `box-a/session/${session.id}`,
    ];
    const put = await fetch(`${hub.base}/api/stream/${streamId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subs }),
    });
    assert.deepEqual((await put.json()).subs, ["network", ...subs]);
    await until(
      async () => frames.some((f) => f.sub === subs[1] && f.frame.type === "snapshot"),
      8000,
      "agent snapshot via mux",
    );
    await fetch(
      `${hub.base}/api/devices/box-a/v1/sessions/${session.id}/agents/main/messages`,
      json({ content: "hi hub", requestId: "hub-1" }),
    );
    await until(
      async () =>
        frames.some(
          (f) =>
            f.sub === subs[1] &&
            f.frame.type === "batch" &&
            f.frame.events.some((e) => e.type === "run_end"),
        ),
      10000,
      "batch via mux",
    );
    assert.ok(frames.some((f) => f.sub === "network" && f.frame.type === "network"));
    assert.ok(frames.some((f) => f.sub === subs[0] && f.frame.type === "tree"));
    assert.ok(frames.some((f) => f.sub === subs[2] && f.frame.type === "session"));
    assert.ok(frames.some((f) => f.sub === subs[1] && f.frame.type === "doc"));
    const bad = await fetch(`${hub.base}/api/stream/${streamId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subs: ["nope/agent"] }),
    });
    assert.equal(bad.status, 400);

    // Offline: kill box-b → offline with a cached tree; proxy answers 503; restart → online again.
    await b.stop("SIGKILL");
    await until(async () => (await status("box-b")) === "offline", 15000, "box-b offline");
    assert.equal((await fetch(`${hub.base}/api/devices/box-b/v1/device`)).status, 503);
    assert.ok(
      (await network()).find((d) => d.id === "box-b")?.tree,
      "cached tree survives offline",
    );
    await b.start();
    await until(async () => (await status("box-b")) === "online", 30000, "box-b back online");

    // Mismatch: same URL, different device (new data dir = new uid).
    const port = b.port;
    await b.stop();
    b = await bootServer({
      home: join(t.root, "b2"),
      startDirs: t.work,
      token: tokenB,
      name: "box-b-new",
      port,
    });
    await until(async () => (await status("box-b")) === "mismatch", 30000, "mismatch");
    registry.forgetUid("box-b"); // what fleet-sdk net register box-b does
    const accepted = await fetch(`${hub.base}/api/devices/box-b/check`, json({}));
    assert.equal((await accepted.json()).status, "online");
    registry.close();
    stop.abort();
  } finally {
    await hub.stop();
    await a.stop();
    await b.stop();
    await t.cleanup();
  }
});

test("hub: pack assets preserve binary bytes, content types, and upstream statuses", async () => {
  const t = await tempStore();
  const token = newToken();
  const binary = Buffer.from([0x00, 0xff, 0xfe, 0x80, 0xc3, 0x28, 0x0d, 0x0a]);
  const assets = new Map([
    ["/v1/packs/binary/assets/image.png", { body: binary, type: "image/png", status: 200 }],
    ["/v1/packs/binary/assets/archive.zip", { body: binary, type: "application/zip", status: 206 }],
    ["/v1/packs/binary/assets/index.js", { body: Buffer.from('export const label = "漢字";\n'), type: "application/javascript; charset=utf-8", status: 200 }],
    ["/v1/packs/binary/assets/missing", { body: Buffer.from('{"error":{"code":"not_found","message":"Missing asset"}}'), type: "application/json; charset=utf-8", status: 404 }],
  ]);
  const upstream = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}` || req.headers["x-fleet-token"] !== token) {
      res.writeHead(401).end();
      return;
    }
    if (req.url === "/v1/device") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ apiVersion: 1, uid: "binary-assets-device", name: "Binary assets" }));
    } else if (req.url === "/v1/events") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(": connected\n\n");
    } else {
      const asset = assets.get(req.url ?? "");
      if (!asset) return void res.writeHead(404).end();
      res.writeHead(asset.status, { "content-type": asset.type });
      res.end(asset.body);
    }
  });
  let stopHub: (() => Promise<void>) | undefined;
  try {
    const listening = once(upstream, "listening");
    upstream.listen(0, "127.0.0.1");
    await listening;
    const address = upstream.address();
    assert.ok(address && typeof address !== "string");
    const networkFile = join(t.root, "binary-network.yaml");
    writeFileSync(networkFile, `devices:\n  binary:\n    kind: url\n    url: http://127.0.0.1:${address.port}\n    token_env: BINARY_TOKEN\n`);
    const hub = await bootHub(join(t.root, "hub"), networkFile, { BINARY_TOKEN: token });
    stopHub = hub.stop;
    const base = hub.base;
    await until(async () => {
      const network = await (await fetch(`${base}/api/network`)).json() as { devices: NetworkDevice[] };
      return network.devices.find((device) => device.id === "binary")?.status === "online";
    }, 15_000, "binary upstream online");
    for (const [path, asset] of assets) {
      const response = await fetch(`${base}/api/devices/binary${path}`);
      assert.equal(response.status, asset.status, path);
      assert.equal(response.headers.get("content-type"), asset.type, path);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), asset.body, path);
    }
  } finally {
    await stopHub?.();
    const closed = Promise.withResolvers<void>();
    upstream.close((error) => error ? closed.reject(error) : closed.resolve());
    upstream.closeAllConnections();
    await closed.promise;
    await t.cleanup();
  }
});

test("incompatible cores remain listed and cannot receive proxied operations", async () => {
  const t = await tempStore();
  const unexpected: string[] = [];
  const core = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/device") res.end(JSON.stringify({ apiVersion: 99, uid: "future-core", name: "Future core" }));
    else { unexpected.push(req.url ?? ""); res.end("{}"); }
  });
  const listening = once(core, "listening");
  core.listen(0, "127.0.0.1");
  await listening;
  const address = core.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  const file = join(t.root, "fleet-network.yaml");
  writeFileSync(file, `devices:\n  future:\n    kind: url\n    url: http://127.0.0.1:${port}\n    token_env: FUTURE_TOKEN\n`);
  const hub = await bootHub(join(t.root, "hub"), file, { FUTURE_TOKEN: newToken() });
  try {
    let device: NetworkDevice | undefined;
    await until(async () => {
      const network = await (await fetch(`${hub.base}/api/network`)).json();
      device = network.devices.find((item: NetworkDevice) => item.id === "future");
      return device?.status === "incompatible";
    }, 10000, "incompatible core still listed");
    assert.equal(device?.info?.apiVersion, 99);
    assert.match(device?.error ?? "", /compatible versions/);
    const terminal = execFileSync(resolve(import.meta.dirname, "../../../fleet"), ["status"], {
      env: { ...process.env, FLEET_HUB_PORT: new URL(hub.base).port }, encoding: "utf8",
    });
    assert.match(terminal, /future\s+incompatible/);
    assert.match(terminal, /Update Fleet clients\/core to compatible versions/);
    const blocked = await fetch(`${hub.base}/api/devices/future/v1/sessions`, json({ name: "Must not reach core" }));
    assert.equal(blocked.status, 503);
    assert.deepEqual(unexpected, []);
  } finally {
    await hub.stop();
    const closed = once(core, "close");
    core.close();
    await closed;
    await t.cleanup();
  }
});

test("URL attachment bootstraps a local operator key and enforces authorization", async () => {
  const t = await tempStore();
  const token = newToken();
  const core = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ apiVersion: 1, uid: "attached-core", name: "Attached", models: [] }));
  });
  core.listen(0, "127.0.0.1");
  await once(core, "listening");
  const address = core.address();
  assert.ok(address && typeof address === "object");
  const file = join(t.root, "fleet-network.yaml");
  writeFileSync(file, "devices: {}\n");
  const hub = await bootHub(join(t.root, "hub"), file, {});
  try {
    const bootstrap = await fetch(`${hub.base}/api/network/management`);
    assert.equal(bootstrap.headers.get("cache-control"), "no-store");
    const management = await bootstrap.json() as { enabled: boolean; operatorKey?: string };
    assert.equal(management.enabled, true);
    assert.match(management.operatorKey ?? "", /^[a-f0-9]{64}$/);
    const key = management.operatorKey!;
    const attach = (authorization: string, coreToken = token, origin = hub.base, url = `http://localhost:${address.port}`) => fetch(`${hub.base}/api/network/management/attach-url`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization, origin },
      body: JSON.stringify({ id: "attached", token: coreToken, url }),
    });
    assert.equal((await attach("")).status, 403);
    assert.equal((await attach(`Bearer ${key}`, token, "https://elsewhere.invalid")).status, 403);
    assert.equal((await attach(`Bearer ${key}`, token, hub.base, `ftp://localhost:${address.port}`)).status, 400);
    assert.equal((await attach(`Bearer ${key}`, newToken())).status, 422);
    assert.equal(readFileSync(file, "utf8"), "devices: {}\n");
    const response = await attach(`Bearer ${key}`);
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { id: "attached" });
    assert.equal((await attach(`Bearer ${key}`)).status, 409);
    assert.ok(!readFileSync(file, "utf8").includes(token));
    assert.ok(!(await (await fetch(`${hub.base}/api/network`)).text()).includes(token));
    assert.ok(!hub.output().includes(token));
    const detach = (authorization: string) => fetch(`${hub.base}/api/network/management/detach`, {
      method: "POST", headers: { "content-type": "application/json", authorization, origin: hub.base },
      body: JSON.stringify({ id: "attached" }),
    });
    assert.equal((await detach("")).status, 403);
    assert.equal((await detach(`Bearer ${key}`)).status, 200);
    assert.equal((await detach(`Bearer ${key}`)).status, 200);
    assert.doesNotMatch(readFileSync(file, "utf8"), /attached/);
    assert.deepEqual((await (await fetch(`${hub.base}/api/network`)).json()).devices, []);
    assert.equal((await fetch(`http://127.0.0.1:${address.port}/v1/device`, {
      headers: { authorization: `Bearer ${token}` },
    })).status, 200);
  } finally {
    await hub.stop();
    core.close();
    await t.cleanup();
  }
});

test("remote-bound hubs never disclose the operator key", async () => {
  const t = await tempStore();
  const file = join(t.root, "fleet-network.yaml");
  writeFileSync(file, "devices: {}\n");
  const key = "c".repeat(64);
  const hub = await bootHub(join(t.root, "hub"), file, {
    FLEET_HUB_OPERATOR_KEY: key,
    FLEET_HUB_HOST: "0.0.0.0",
  });
  try {
    const response = await fetch(`${hub.base}/api/network/management`);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { enabled: false });
    const blocked = await fetch(`${hub.base}/api/network/management/detach`, {
      ...json({ id: "anything" }),
      headers: { "content-type": "application/json", authorization: `Bearer ${key}`, origin: hub.base },
    });
    assert.equal(blocked.status, 403);
  } finally {
    await hub.stop();
    await t.cleanup();
  }
});

test("malformed explicit operator keys fail closed", async () => {
  const t = await tempStore();
  const file = join(t.root, "fleet-network.yaml");
  writeFileSync(file, "devices: {}\n");
  const hub = await bootHub(join(t.root, "hub"), file, { FLEET_HUB_OPERATOR_KEY: "not-a-key" });
  try {
    const response = await fetch(`${hub.base}/api/network/management`);
    assert.deepEqual(await response.json(), { enabled: false });
    const blocked = await fetch(`${hub.base}/api/network/management/detach`, {
      ...json({ id: "anything" }),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${"a".repeat(64)}`,
        origin: hub.base,
      },
    });
    assert.equal(blocked.status, 403);
  } finally {
    await hub.stop();
    await t.cleanup();
  }
});

test("missing Docker or exe.dev checkout inputs fail before provider calls, definitions or secrets", async () => {
  const t = await tempStore();
  const home = join(t.root, "hub");
  const file = join(t.root, "fleet-network.yaml");
  const previous = { FLEET_HOME: process.env.FLEET_HOME, PATH: process.env.PATH };
  const registry = new NetworkRegistry(join(t.root, "network.sqlite"));
  try {
    process.env.FLEET_HOME = home;
    const bin = join(t.root, "bin");
    const calls = join(t.root, "provider-calls");
    mkdirSync(bin);
    writeFileSync(calls, "");
    for (const command of ["docker", "ssh"])
      writeFileSync(join(bin, command), `#!/bin/sh\nprintf '${command} %s\\n' "$*" >> '${calls}'\nexit 1\n`, { mode: 0o700 });
    process.env.PATH = `${bin}:${previous.PATH}`;
    writeFileSync(file, "devices: {}\n");
    const incomplete = join(t.root, "incomplete-install");
    const noTemplate = join(t.root, "without-service-template");
    for (const path of [
      "apps/fleet-backend/package.json", "apps/fleet-backend/package-lock.json",
      "apps/fleet-backend/src/main.ts", "apps/fleet-sdk/package.json", "apps/fleet-sdk/package-lock.json",
    ]) {
      mkdirSync(dirname(join(noTemplate, path)), { recursive: true });
      writeFileSync(join(noTemplate, path), "{}");
    }
    mkdirSync(join(noTemplate, "apps/fleet-sdk/src"), { recursive: true });
    mkdirSync(join(noTemplate, "apps/proactive-dpi-demo/mock-repo-template"), { recursive: true });
    const monitor = { check() { assert.fail("Missing inputs must not register a core"); } } as unknown as DeviceMonitor;
    for (const [kind, root, missing] of [
      ["docker", incomplete, /build files are missing:.*vendor\/tuxee\/go\.mod/],
      ["exe-dev", incomplete, /source deployment files are missing:.*apps\/fleet-backend\/src/],
      ["exe-dev", noTemplate, /source deployment files are missing:.*fleet-backend-user\.service/],
    ] as const) {
      const operation = crypto.randomUUID();
      const id = `missing-${operation.slice(0, 20)}`;
      submitProvision(operation, { id, kind }, file, root, registry, monitor);
      await until(async () => readProvision(operation)?.state === "failed");
      const result = readProvision(operation)!;
      assert.equal(result.definitionSaved, false);
      assert.match(result.message ?? "", missing);
      assert.match(result.message ?? "", /FLEET_CHECKOUT_ROOT/);
      assert.equal(readFileSync(file, "utf8"), "devices: {}\n");
      assert.equal(registry.get(id), undefined);
      assert.equal(existsSync(join(home, "desktop-secrets")), false);
    }
    assert.equal(readFileSync(calls, "utf8"), "");
  } finally {
    for (const name of ["FLEET_HOME", "PATH"] as const) {
      if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name];
    }
    registry.close();
    await t.cleanup();
  }
});

test("binary-style hub launch resolves checkout sources independently of the network directory", async () => {
  const t = await tempStore();
  const key = "d".repeat(64);
  const repository = resolve(import.meta.dirname, "../../..");
  const outside = join(t.root, "invocation");
  const checkout = join(t.root, "checkout");
  const bin = join(t.root, "bin");
  mkdirSync(outside);
  mkdirSync(bin);
  for (const command of ["ssh", "docker"])
    writeFileSync(join(bin, command), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
  for (const path of [
    "apps/fleet-backend/package.json", "apps/fleet-backend/package-lock.json", "apps/fleet-backend/src/main.ts",
    "apps/fleet-backend/deploy/fleet-backend-user.service", "apps/fleet-sdk/package.json", "apps/fleet-sdk/package-lock.json",
  ]) {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    writeFileSync(join(checkout, path), "{}");
  }
  mkdirSync(join(checkout, "apps/fleet-sdk/src"), { recursive: true });
  mkdirSync(join(checkout, "apps/proactive-dpi-demo/mock-repo-template"), { recursive: true });
  try {
    const cases = [
      { app: repository, file: join(outside, "root.yaml") },
      { app: join(repository, "apps/fleet-sdk/src"), file: join(outside, "nested.yaml") },
      { app: outside, file: join(checkout, "config/network.yaml") },
      { app: outside, file: join(outside, "override.yaml"), override: "../checkout" },
    ];
    for (const [index, scenario] of cases.entries()) {
      mkdirSync(dirname(scenario.file), { recursive: true });
      writeFileSync(scenario.file, "devices: {}\n");
      const home = join(t.root, `hub-${index}`);
      const hub = await bootHub(home, scenario.file, {
        FLEET_HUB_OPERATOR_KEY: key,
        FLEET_HUB_APP_DIR: scenario.app,
        ...(scenario.override ? { FLEET_CHECKOUT_ROOT: scenario.override } : {}),
        PATH: `${bin}:${process.env.PATH}`,
      });
      try {
        const post = (path: string, body: unknown) => fetch(`${hub.base}/api/network/management/${path}`, {
          ...json(body),
          headers: { "content-type": "application/json", authorization: `Bearer ${key}`, origin: hub.base },
        });
        const kinds = scenario.app === outside ? ["exe-dev"] as const : ["docker", "exe-dev"] as const;
        for (const kind of kinds) {
          const operation = crypto.randomUUID();
          assert.equal((await post("provision", { operation, id: `source-check-${kind}`, kind })).status, 202);
          let result: { state?: string; definitionSaved?: boolean; message?: string } = {};
          await until(async () => {
            result = await (await post("provision-status", { operation })).json();
            return result.state === "failed";
          });
          // Reaching inventory proves preflight used the checkout, not config dirname or appDir/../...
          assert.match(result.message ?? "", kind === "docker" ? /Docker access/ : /exe\.dev access is unavailable/);
          assert.equal(result.definitionSaved, false);
          assert.equal(readFileSync(scenario.file, "utf8"), "devices: {}\n");
          assert.equal(existsSync(join(home, "desktop-secrets")), false);
        }
      } finally {
        await hub.stop();
      }
    }
  } finally {
    await t.cleanup();
  }
});

test("provisioning rejects port conflicts and records a replay-safe failure after save", async () => {
  const t = await tempStore();
  const key = "b".repeat(64);
  const file = join(t.root, "fleet-network.yaml");
  const bin = join(t.root, "bin");
  mkdirSync(bin);
  const docker = join(bin, "docker");
  const log = join(t.root, "docker.log");
  writeFileSync(docker, `#!/bin/sh
printf '%s\n' "$1 $2" >> "$FAKE_DOCKER_LOG"
case "$1 $2" in
  'container ls'|'volume ls') test ! -f "$FAKE_DOCKER_LOG.unavailable" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  writeFileSync(join(bin, "ssh"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
  writeFileSync(file, "devices: {}\n");
  const hub = await bootHub(join(t.root, "hub"), file, {
    FLEET_HUB_OPERATOR_KEY: key, FAKE_DOCKER_LOG: log, PATH: `${bin}:${process.env.PATH}`,
  });
  const blocker = createServer();
  blocker.listen(0, "127.0.0.1");
  await once(blocker, "listening");
  try {
    const post = (path: string, body: unknown, authorization = `Bearer ${key}`) => fetch(`${hub.base}/api/network/management/${path}`, {
      method: "POST", headers: { "content-type": "application/json", authorization, origin: hub.base }, body: JSON.stringify(body),
    });
    const terminal = async (operation: string) => {
      let status: { state?: string; definitionSaved?: boolean; message?: string; ports?: { port: number; desktopPort?: number } } = {};
      await until(async () => {
        status = await (await post("provision-status", { operation })).json();
        return status.state === "failed" || status.state === "complete";
      });
      return status;
    };
    writeFileSync(`${log}.unavailable`, "");
    const missing = { operation: "0".repeat(36), id: "missing-docker", kind: "docker", port: await freePort(), desktopPort: await freePort() };
    assert.equal((await post("provision", missing)).status, 202);
    assert.match((await terminal(missing.operation)).message ?? "", /Docker access/);
    assert.equal(readFileSync(file, "utf8"), "devices: {}\n");
    await import("node:fs/promises").then(({ unlink }) => unlink(`${log}.unavailable`));
    const port = await freePort();
    const address = blocker.address();
    assert.ok(address && typeof address === "object");
    const conflict = { operation: "1".repeat(36), id: "conflict", kind: "docker", port: address.port, desktopPort: port };
    assert.equal((await post("provision", conflict)).status, 202);
    assert.match((await terminal(conflict.operation)).message ?? "", /ports are already in use/);
    assert.equal(readFileSync(file, "utf8"), "devices: {}\n");
    const build = { operation: "2".repeat(36), id: "build-fail", kind: "docker", port, desktopPort: await freePort() };
    assert.equal((await post("provision", build)).status, 202);
    assert.equal((await terminal(build.operation)).definitionSaved, true);
    assert.equal((await post("provision", build)).status, 202);
    assert.equal((await terminal(build.operation)).state, "failed");
    assert.equal(readFileSync(log, "utf8").split("\n").filter((line) => line.startsWith("build ")).length, 1);
    assert.equal((await post("desktop", { id: build.id, reveal: true }, "")).status, 403);
    const secret = readFileSync(join(t.root, "hub", "desktop-secrets", `${build.id}.password`), "utf8");
    assert.ok(!(await (await post("provision-status", { operation: build.operation })).text()).includes(secret));
    assert.ok(!hub.output().includes(secret));
    assert.ok(!readFileSync(file, "utf8").includes(secret));
    const duplicate = { ...build, operation: "4".repeat(36) };
    assert.equal((await post("provision", duplicate)).status, 202);
    assert.match((await terminal(duplicate.operation)).message ?? "", /ID already exists/);
    const automatic = { operation: "5".repeat(36), id: "auto-ports", kind: "docker" };
    assert.equal((await post("provision", automatic)).status, 202);
    const automaticStatus = await terminal(automatic.operation);
    assert.equal(automaticStatus.definitionSaved, true);
    assert.ok(automaticStatus.ports);
    const chosen = automaticStatus.ports;
    assert.notEqual(chosen.port, chosen.desktopPort);
    for (const selected of [chosen.port, chosen.desktopPort]) {
      assert.ok(Number.isInteger(selected) && selected! > 0 && selected! <= 65535);
      assert.ok(![address.port, build.port, build.desktopPort].includes(selected!));
    }
    const saved = parseNetworkConfig(readFileSync(file, "utf8"), file).devices[automatic.id]!;
    assert.equal(saved.port, chosen.port);
    assert.equal(saved.desktopPort, chosen.desktopPort);
    assert.equal((await post("provision", automatic)).status, 202);
    assert.deepEqual((await terminal(automatic.operation)).ports, chosen);
    const partial = { operation: "6".repeat(36), id: "auto-desktop", kind: "docker", port: await freePort() };
    assert.equal((await post("provision", partial)).status, 202);
    const partialStatus = await terminal(partial.operation);
    assert.equal(partialStatus.definitionSaved, true);
    assert.equal(partialStatus.ports?.port, partial.port);
    assert.ok(partialStatus.ports?.desktopPort);
    assert.notEqual(partialStatus.ports.desktopPort, partial.port);
    const remote = { operation: "7".repeat(36), id: "remote-default", kind: "exe-dev" };
    assert.equal((await post("provision", remote)).status, 202);
    assert.deepEqual((await terminal(remote.operation)).ports, { port: 4780 });
    for (const invalid of [0, -1, 65536, null, "4780"]) {
      assert.equal((await post("provision", { ...automatic, port: invalid })).status, 400);
    }
  } finally {
    blocker.close();
    await hub.stop();
    await t.cleanup();
  }
});

test("real Docker: provision, reveal, pause, resume and detach a Tuxee device", {
  skip: process.env.FLEET_TEST_DOCKER !== "1", timeout: 240_000,
}, async () => {
  const t = await tempStore();
  const key = "c".repeat(64);
  const file = join(t.root, "fleet-network.yaml");
  writeFileSync(file, "devices: {}\n");
  const id = `issue5-e2e-${process.pid}`;
  const name = `meall-fleet-${id}`;
  const hubHome = join(t.root, "hub");
  let hub = await bootHub(hubHome, file, { FLEET_HUB_OPERATOR_KEY: key });
  const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  try {
    const post = async (path: string, body: unknown, authorization = `Bearer ${key}`) => {
      const response = await fetch(`${hub.base}/api/network/management/${path}`, {
        method: "POST", headers: { "content-type": "application/json", authorization, origin: hub.base }, body: JSON.stringify(body),
      });
      return { status: response.status, cache: response.headers.get("cache-control"), data: await response.json() };
    };
    const network = async () => (await (await fetch(`${hub.base}/api/network`)).json()).devices as NetworkDevice[];
    const waitStatus = (status: string) => until(async () => (await network()).find((device) => device.id === id)?.status === status, 15_000, status);
    const operation = "3".repeat(36);
    assert.equal((await post("provision", { operation, id, kind: "docker" })).status, 202);
    let result;
    await until(async () => {
      result = (await post("provision-status", { operation })).data;
      return result.state === "failed" || result.state === "complete";
    }, 180_000, "provisioning terminal state");
    assert.equal(result!.state, "complete", JSON.stringify(result));
    const { port, desktopPort } = result!.ports;
    assert.ok(port > 0 && desktopPort > 0 && port !== desktopPort);
    await waitStatus("online");
    await until(async () => (await post("desktop", { id, reveal: false })).status === 200, 25_000, "Tuxee ready");
    const desktop = await post("desktop", { id, reveal: false });
    assert.deepEqual(desktop.data, { url: `http://127.0.0.1:${desktopPort}`, passwordAvailable: true });
    assert.equal((await post("desktop", { id, reveal: true }, "")).status, 403);
    const reveal = await post("desktop", { id, reveal: true });
    assert.equal(reveal.cache, "no-store");
    const password = reveal.data.password;
    assert.match(password, /^[A-Za-z0-9_-]{32}$/);
    assert.ok(!docker("logs", name).includes(password));
    assert.ok(!docker("inspect", name).includes(password));
    assert.ok(!JSON.stringify(await network()).includes(password));
    assert.ok(!JSON.stringify((await post("provision-status", { operation })).data).includes(password));

    // A local deployment stops/restarts the hub while a Docker update recreates the device.
    // The recreated container must rediscover the hub-owned secret without its value crossing APIs or logs.
    await hub.stop();
    const savedHome = process.env.FLEET_HOME;
    const registry = new NetworkRegistry(join(hubHome, "network.sqlite"));
    try {
      process.env.FLEET_HOME = hubHome;
      const config = {
        ...parseNetworkConfig(readFileSync(file, "utf8"), file),
        root: resolve(import.meta.dirname, "../../.."),
      };
      syncConfigToRegistry(config, registry);
      await drivers.docker.update!(config.devices[id]!, { config, registry, args: [], log() {} });
    } finally {
      registry.close();
      if (savedHome === undefined) delete process.env.FLEET_HOME;
      else process.env.FLEET_HOME = savedHome;
    }
    hub = await bootHub(hubHome, file, { FLEET_HUB_OPERATOR_KEY: key });
    await waitStatus("online");
    await until(async () => (await post("desktop", { id, reveal: false })).status === 200, 25_000, "Tuxee ready after update");
    assert.deepEqual((await post("desktop", { id, reveal: true })).data, { password });
    assert.ok(!docker("logs", name).includes(password));
    assert.ok(!docker("inspect", name).includes(password));

    assert.equal((await post("docker-power", { id, paused: true })).status, 200);
    await waitStatus("paused");
    assert.equal((await post("docker-power", { id, paused: false })).status, 200);
    await waitStatus("online");
    assert.equal((await post("detach", { id })).status, 200);
    assert.equal(docker("inspect", "--format", "{{.State.Running}}", name).trim(), "true");
    assert.deepEqual(await network(), []);
    assert.equal((await post("attach-docker", { id, port: port === 1 ? 2 : 1, desktopPort })).status, 422);
    docker("stop", name);
    assert.equal((await post("attach-docker", { id, port, desktopPort })).status, 422);
    assert.equal(docker("inspect", "--format", "{{.State.Running}}", name).trim(), "false");
    docker("start", name);
    await until(async () => (await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => undefined))?.ok === true, 30_000);
    assert.equal((await post("attach-docker", { id, port, desktopPort })).status, 201);
    await waitStatus("online");
    assert.equal((await post("docker-delete", { id, confirmation: id }, "")).status, 403);
    assert.equal((await post("docker-delete", { id, confirmation: "wrong-device" })).status, 400);
    assert.equal(docker("inspect", "--format", "{{.State.Running}}", name).trim(), "true");
    const holder = `${name}-holder`;
    docker("create", "--name", holder, "--volume", `${name}-work:/held`,
      "--entrypoint", "sleep", `meall-fleet-sandbox:${id}`, "600");
    try {
      assert.equal((await post("docker-delete", { id, confirmation: id })).status, 409);
      assert.ok((await network()).some(device => device.id === id));
      assert.ok(existsSync(join(t.root, "hub", "desktop-secrets", `${id}.password`)));
    } finally {
      docker("rm", "-f", holder);
    }
    assert.equal((await post("docker-delete", { id, confirmation: id })).status, 200);
    assert.throws(() => docker("container", "inspect", name));
    for (const suffix of ["data", "work", "tuxee-state", "tuxee-root", "tuxee-init"])
      assert.throws(() => docker("volume", "inspect", `${name}-${suffix}`));
    assert.equal(existsSync(join(t.root, "hub", "desktop-secrets", `${id}.password`)), false);
    assert.deepEqual(await network(), []);
  } finally {
    await hub.stop();
    const cleanup = (...args: string[]) => { try { docker(...args); } catch {} };
    cleanup("unpause", name);
    cleanup("rm", "-f", name);
    cleanup("volume", "rm", ...["data", "work", "tuxee-state", "tuxee-root", "tuxee-init"].map((suffix) => `${name}-${suffix}`));
    cleanup("image", "rm", `meall-fleet-sandbox:${id}`);
    await t.cleanup();
  }
});

test("unreadable fleet-network.yaml: mutations name the YAML problem and log the real cause (#144)", async () => {
  const t = await tempStore();
  const key = "b".repeat(64);
  const file = join(t.root, "fleet-network.yaml");
  writeFileSync(file, 'devices:\n  broken-icon:\n    kind: url\n    url: "http://127.0.0.1:1"\n');
  const hub = await bootHub(join(t.root, "hub"), file, { FLEET_HUB_OPERATOR_KEY: key });
  try {
    const post = (path: string, body: unknown) =>
      fetch(`${hub.base}/api/network/management/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}`, origin: hub.base },
        body: JSON.stringify(body),
      });
    // Healthy file: an icon save on a config-source device still succeeds.
    const healthy = await post("device-icon", { id: "broken-icon", icon: "server" });
    assert.equal(healthy.status, 200);
    assert.match(readFileSync(file, "utf8"), /icon: server/);
    // Then a manual edit breaks the YAML with a duplicate key.
    writeFileSync(file, `devices:\n  broken-icon:\n    kind: url\n    url: "http://127.0.0.1:1"\n    icon: server\n    host: 127.0.0.1\n    host: 0.0.0.0\n`);
    const icon = await post("device-icon", { id: "broken-icon", icon: "laptop" });
    assert.equal(icon.status, 500);
    const iconMessage = ((await icon.json()) as { error: { message: string } }).error.message;
    assert.match(iconMessage, /^fleet-network\.yaml could not be parsed: /);
    assert.match(iconMessage, /Map keys must be unique/);
    assert.match(iconMessage, /Fix the file and retry\./);
    assert.ok(!iconMessage.includes(t.root), `leaked filesystem path: ${iconMessage}`);
    const detach = await post("detach", { id: "broken-icon" });
    assert.equal(detach.status, 500);
    assert.match(((await detach.json()) as { error: { message: string } }).error.message, /could not be parsed/);
    const operation = "0".repeat(36);
    assert.equal((await post("provision", { operation, id: "next-device", kind: "docker", port: await freePort(), desktopPort: await freePort() })).status, 202);
    let status: { state?: string; message?: string } = {};
    await until(async () => {
      status = (await (await post("provision-status", { operation })).json()) as { state?: string; message?: string };
      return status.state === "failed";
    }, 15_000, "provision failure");
    assert.match(status.message ?? "", /could not be parsed/);
    // The hub log names the underlying YAML error and the config file path.
    await until(() => hub.output().includes("Map keys must be unique") && hub.output().includes(file), 10_000, "server log");
    // Unknown failures keep the generic message but are logged with the cause.
    rmSync(file);
    mkdirSync(file);
    const unknown = await post("detach", { id: "broken-icon" });
    assert.equal(unknown.status, 500);
    assert.match(((await unknown.json()) as { error: { message: string } }).error.message, /Could not complete detachment/);
    await until(() => hub.output().includes("EISDIR") && hub.output().includes(file), 10_000, "server log for unknown failure");
    rmSync(file, { recursive: true });
  } finally {
    await hub.stop();
    await t.cleanup();
  }
});
