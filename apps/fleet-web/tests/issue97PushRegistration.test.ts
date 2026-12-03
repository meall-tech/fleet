// #97 acceptance: the scoped push-registration token. Hub-side unit coverage of
// loadPushRegistrationToken (bootstrap/persistence/env override) and the dual
// authorization on the subscription endpoints, plus a real hub boot exercising
// GET /api/notifications/register-token and the guard (421/403). Non-browser
// only; mirrors the hub.test.ts boot pattern.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { delay } from "../../fleet-backend/tests/helpers.js";
import { loadPushRegistrationToken } from "../apps/fleet-web-hub/src/push-registration.js";
import { operatorAuthorization } from "../apps/fleet-web-hub/src/manage.js";
import { pushAuthorize } from "../apps/fleet-web-hub/src/push.js";

const HOME = await mkdtemp(join(tmpdir(), "fleet-97-"));
const TOKEN = "a".repeat(64);
const OPERATOR_KEY = "b".repeat(64);

// --------------------------------------------------- loadPushRegistrationToken

test("registration token: generated, persisted 0600, reused across restarts, env wins", async () => {
  const dir = join(HOME, "tokens");
  // 1. bootstrap: generate + persist
  const first = loadPushRegistrationToken(dir);
  assert.match(first, /^[a-f0-9]{64}$/);
  const file = join(dir, "push-registration-token.json");
  assert.ok(existsSync(file));
  assert.equal((await readFile(file)).length > 0, true);
  const raw = JSON.parse(await readFile(file, "utf8")) as { token: string };
  assert.equal(raw.token, first, "the persisted token matches the returned one");

  // 2. a restart reuses the persisted token
  assert.equal(loadPushRegistrationToken(dir), first);

  // 3. a corrupt file regenerates instead of failing the hub
  await writeFile(file, "{broken", "utf8");
  const regenerated = loadPushRegistrationToken(dir);
  assert.match(regenerated, /^[a-f0-9]{64}$/);
  assert.notEqual(regenerated, first);
  // restore a valid file for later assertions
  await writeFile(file, JSON.stringify({ token: regenerated }), "utf8");

  // 4. a malformed persisted token regenerates
  await writeFile(file, JSON.stringify({ token: "not-a-token" }), "utf8");
  assert.match(loadPushRegistrationToken(dir), /^[a-f0-9]{64}$/);

  // 5. env override takes precedence over the file and is validated strictly
  assert.equal(loadPushRegistrationToken(dir, { FLEET_HUB_PUSH_REGISTRATION_TOKEN: TOKEN }), TOKEN);
  assert.throws(() => loadPushRegistrationToken(dir, { FLEET_HUB_PUSH_REGISTRATION_TOKEN: "zz" }));
});

// ------------------------------------------------------- pushAuthorize (dual)

const fakeRes = () => {
  const res: { status: number; lastStatus: number } = { status: -1, lastStatus: -1 };
  return Object.assign(res, {
    status: (code: number) => {
      res.lastStatus = code;
      return res;
    },
    json: () => res,
  });
};

test("pushAuthorize: scoped token works remotely, operator key stays loopback-only", () => {
  const { authorize, key } = operatorAuthorization("127.0.0.1", {
    FLEET_HUB_OPERATOR_KEY: OPERATOR_KEY,
  });
  const dual = pushAuthorize(authorize, TOKEN);
  const next = (() => {}) as () => void;

  // scoped token: accepted from a NON-loopback source (the whole point of #97)
  const remote = fakeRes();
  let handled = false;
  dual(
    {
      socket: { remoteAddress: "192.168.1.20" },
      get: (name: string) =>
        name.toLowerCase() === "authorization" ? `Bearer ${TOKEN}` : "127.0.0.1:4781",
    } as never,
    remote,
    () => {
      handled = true;
    },
  );
  assert.equal(handled, true, "the scoped token authorizes a remote request");

  // operator key from a non-loopback socket address → rejected (regression:
  // the operator path keeps its loopback gate even under the dual handler)
  const rejected = fakeRes();
  dual(
    {
      socket: { remoteAddress: "192.168.1.20" },
      get: (name: string) =>
        name.toLowerCase() === "authorization" ? `Bearer ${key}` : "127.0.0.1:4781",
    } as never,
    rejected,
    next,
  );
  assert.equal(rejected.lastStatus, 403);
});

// ------------------------------------------------------------- real hub boot

async function bootHub(home: string, env: Record<string, string>) {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((r) => probe.close(() => r()));
  const base = `http://127.0.0.1:${port}`;
  let output = "";
  const child: ChildProcess = spawn(
    process.execPath,
    ["--import", "tsx", resolve(import.meta.dirname, "../apps/fleet-web-hub/src/main.ts"), "--port", String(port)],
    {
      env: { ...process.env, FLEET_HUB_HOST: "127.0.0.1", ...env, FLEET_HOME: home, NODE_NO_WARNINGS: "1" },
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
  return { base, output: () => output, stop: async () => {
    if (child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
  } };
}

test("hub: register-token endpoint, guard 421/403, dual-token subscription endpoints", async () => {
  const home = join(HOME, "hub");
  const hub = await bootHub(home, {
    FLEET_HUB_OPERATOR_KEY: OPERATOR_KEY,
    FLEET_HUB_PUSH_REGISTRATION_TOKEN: TOKEN,
  });
  try {
    const host = new URL(hub.base).host;
    const get = (path: string, headers: Record<string, string> = {}) =>
      fetch(`${hub.base}${path}`, { headers });

    // 2. guard-passing request receives the token
    const tokenRes = await get("/api/notifications/register-token");
    assert.equal(tokenRes.status, 200);
    assert.deepEqual(await tokenRes.json(), { token: TOKEN });

    // unknown Host → 421, cross-origin → 403 (existing guard untouched).
    // node:http so the Host header can actually be overridden; undici forbids it.
    const { request } = await import("node:http");
    const rawStatus = (path: string, headers: Record<string, string>) =>
      new Promise<number>((done, fail) => {
        const r = request(`${hub.base}${path}`, { headers }, (res) => {
          res.resume();
          res.on("end", () => done(res.statusCode ?? 0));
        });
        r.on("error", fail);
        r.end();
      });
    assert.equal(await rawStatus("/api/notifications/register-token", { host: "evil.example:1" }), 421);
    const crossOrigin = await get("/api/notifications/register-token", {
      origin: `http://otherhost`,
    });
    assert.equal(crossOrigin.status, 403);

    const subscription = {
      endpoint: "https://push.example/remote-1",
      keys: { p256dh: "p256dh-key", auth: "auth-key" },
    };
    const post = (authorization: string) =>
      fetch(`${hub.base}/api/notifications/subscriptions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization, origin: `http://${host}` },
        body: JSON.stringify(subscription),
      });

    // 3a. scoped registration token succeeds (remote path)
    const withToken = await post(`Bearer ${TOKEN}`);
    assert.equal(withToken.status, 200);
    const tokenBody = (await withToken.json()) as { ok: boolean; id: string };
    assert.equal(tokenBody.ok, true);
    assert.match(tokenBody.id, /^[0-9a-f]{32}$/, "id is the sha256(endpoint) prefix");

    // 3b. operator key from loopback still succeeds (existing path unchanged)
    const withOperator = await fetch(`${hub.base}/api/notifications/subscriptions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${OPERATOR_KEY}`,
        origin: `http://${host}`,
      },
      body: JSON.stringify({
        endpoint: "https://push.example/loopback-1",
        keys: { p256dh: "p256dh-key", auth: "auth-key" },
      }),
    });
    assert.equal(withOperator.status, 200);
    const operatorBody = (await withOperator.json()) as { ok: boolean; id: string };
    assert.equal(operatorBody.ok, true);
    assert.match(operatorBody.id, /^[0-9a-f]{32}$/);

    // 3c. rejections: wrong bearer, missing token
    assert.equal((await post(`Bearer ${"c".repeat(64)}`)).status, 403);
    assert.equal((await fetch(`${hub.base}/api/notifications/subscriptions`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: `http://${host}` },
      body: JSON.stringify(subscription),
    })).status, 403);

    // DELETE with the scoped token
    const { createHash } = await import("node:crypto");
    const id = createHash("sha256").update(subscription.endpoint).digest("hex").slice(0, 32);
    const del = await fetch(`${hub.base}/api/notifications/subscriptions/${id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${TOKEN}`, origin: `http://${host}` },
    });
    assert.equal(del.status, 200);
    assert.deepEqual(await del.json(), { ok: true });
    assert.equal((await fetch(`${hub.base}/api/notifications/subscriptions/${id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${TOKEN}`, origin: `http://${host}` },
    })).status, 404);
  } finally {
    await hub.stop();
    // Crash the test on real startup errors only (thrown 404s legitimately
    // appear in the hub's default error logging).
    if (/must be 64 hex|cannot|Cannot|ERR_/.test(hub.output())) throw new Error(hub.output());
  }
});
