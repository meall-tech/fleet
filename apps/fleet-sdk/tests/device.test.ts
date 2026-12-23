import assert from "node:assert/strict";
import { once } from "node:events";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { access, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { deviceCommand } from "../scripts/device.js";
import { drivers, runDeviceAdd } from "../src/node/drivers.js";
import { parseNetworkConfig } from "../src/node/config.js";
import { NetworkRegistry } from "../src/node/registry.js";

test("URL devices reject provisioning without registering or probing a core", async () => {
  const config = parseNetworkConfig("devices:\n  remote:\n    kind: url\n    url: https://example.invalid");
  const directory = await mkdtemp(join(tmpdir(), "fleet-device-intent-"));
  const registry = new NetworkRegistry(join(directory, "network.sqlite"));
  try {
    await assert.rejects(
      runDeviceAdd(config.devices.remote!, "provision", { config, registry, args: [], log: assert.fail }),
      /url does not support provision/,
    );
    assert.equal(registry.list().length, 0);
  } finally {
    registry.close();
    await rm(directory, { recursive: true, force: true });
  }
});

// Exercise the add path without a Docker daemon or mutations to a real core.
test("adding an existing managed Docker core attaches without deploying or starting it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-device-"));
  const token = `fleet_${"a".repeat(43)}`;
  const server = createServer((request, response) => {
    assert.equal(request.url, "/v1/device");
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ name: "sandbox", uid: "sandbox-test", models: [] }));
  });
  const keys = ["PATH", "FLEET_HOME", "FLEET_NETWORK_FILE", "FLEET_INVOKE_DIR", "FLEET_TEST_DOCKER_LOG", "FLEET_TEST_DOCKER_TOKEN", "FLEET_TEST_DOCKER_RUNNING"] as const;
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const bin = join(directory, "bin");
    const log = join(directory, "docker.log");
    await mkdir(bin);
    await writeFile(join(bin, "docker"), `#!/bin/sh
printf '%s\\n' "$*" >> "$FLEET_TEST_DOCKER_LOG"
case "$1" in
  inspect)
    case "$3" in
      *meall.fleet.device*) printf 'sandbox\\n' ;;
      *State.Running*) printf '%s\\n' "$FLEET_TEST_DOCKER_RUNNING" ;;
      *) exit 90 ;;
    esac ;;
  exec) printf '%s\\n' "$FLEET_TEST_DOCKER_TOKEN" ;;
  *) exit 91 ;;
esac
`, { mode: 0o700 });
    process.env.PATH = `${bin}:${saved.get("PATH") ?? ""}`;
    process.env.FLEET_HOME = join(directory, "home");
    process.env.FLEET_NETWORK_FILE = join(directory, "fleet-network.yaml");
    process.env.FLEET_INVOKE_DIR = directory;
    process.env.FLEET_TEST_DOCKER_LOG = log;
    process.env.FLEET_TEST_DOCKER_TOKEN = token;
    process.env.FLEET_TEST_DOCKER_RUNNING = "true";
    await deviceCommand(["add", "docker", "sandbox", "--port", String(address.port), "--desktop-port", "4783"]);
    const calls = (await readFile(log, "utf8")).trim().split("\n");
    assert.equal(calls.filter((line) => line.startsWith("inspect ")).length, 3);
    assert.equal(calls.filter((line) => line.startsWith("exec ")).length, 1);
    assert.ok(calls.every((line) => /^(inspect|exec) /.test(line)));

    // Safe attachment must still refuse a stopped core, not start/recreate it.
    await writeFile(process.env.FLEET_NETWORK_FILE, "devices: {}\n");
    await writeFile(log, "");
    process.env.FLEET_TEST_DOCKER_RUNNING = "false";
    await assert.rejects(deviceCommand(["add", "docker", "sandbox", "--port", String(address.port), "--desktop-port", "4783"]), /Docker core is stopped/);
    assert.ok((await readFile(log, "utf8")).trim().split("\n").every((line) => line.startsWith("inspect ")));
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await promisify(server.close.bind(server))();
    await rm(directory, { recursive: true, force: true });
  }
});

test("missing checkout inputs leave CLI Docker/exe.dev additions and Docker recreation unchanged", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-device-preflight-"));
  const keys = ["PATH", "FLEET_HOME", "FLEET_NETWORK_FILE", "FLEET_INVOKE_DIR"] as const;
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  const server = createServer((_request, response) => { response.writeHead(404).end(); });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const bin = join(directory, "bin");
    const calls = join(directory, "calls");
    await mkdir(bin);
    await writeFile(calls, "");
    for (const command of ["docker", "ssh"])
      await writeFile(join(bin, command), `#!/bin/sh\nprintf '${command} %s\\n' "$*" >> '${calls}'\nexit 1\n`, { mode: 0o700 });
    process.env.PATH = `${bin}:${saved.get("PATH") ?? ""}`;
    process.env.FLEET_HOME = join(directory, "home");
    process.env.FLEET_NETWORK_FILE = join(directory, "fleet-network.yaml");
    process.env.FLEET_INVOKE_DIR = directory;
    await writeFile(process.env.FLEET_NETWORK_FILE, "devices: {}\n");
    for (const kind of ["docker", "exe-dev"]) {
      await assert.rejects(deviceCommand([
        "add", kind, `new-${kind}`, "--port", "4780", "--desktop-port", "4783",
        "--url", `http://127.0.0.1:${address.port}`,
      ]), /files are missing/);
      assert.equal(await readFile(process.env.FLEET_NETWORK_FILE, "utf8"), "devices: {}\n");
      await assert.rejects(access(join(process.env.FLEET_HOME, "network.sqlite")), { code: "ENOENT" });
      await assert.rejects(access(join(process.env.FLEET_HOME, "desktop-secrets")), { code: "ENOENT" });
    }
    const original = "devices:\n  sandbox:\n    kind: docker\n    port: 4782\n    desktop_port: 4783\n";
    await writeFile(process.env.FLEET_NETWORK_FILE, original);
    await assert.rejects(deviceCommand(["edit", "sandbox", "--desktop-port", "4784"]), /build files are missing/);
    assert.equal(await readFile(process.env.FLEET_NETWORK_FILE, "utf8"), original);
    const registry = new NetworkRegistry(join(process.env.FLEET_HOME, "network.sqlite"));
    try {
      assert.deepEqual(registry.list(), []);
    } finally {
      registry.close();
    }
    assert.ok(!(await readdir(directory)).some((name) => name.includes(".backup-")));
    const commands = (await readFile(calls, "utf8")).trim().split("\n");
    assert.ok(commands.every((line) => line.startsWith("docker inspect ")));
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await promisify(server.close.bind(server))();
    await rm(directory, { recursive: true, force: true });
  }
});

test("Docker edits recreate on desktop changes and keep direct API URLs aligned", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-edit-"));
  const saved = { FLEET_HOME: process.env.FLEET_HOME, FLEET_NETWORK_FILE: process.env.FLEET_NETWORK_FILE };
  const original = { up: drivers.docker.up, destroy: drivers.docker.destroy };
  const calls: string[] = [];
  try {
    process.env.FLEET_HOME = join(directory, "home");
    process.env.FLEET_NETWORK_FILE = join(directory, "fleet-network.yaml");
    // The edit recreates a sandbox, so its isolated config needs checkout inputs.
    for (const path of ["apps", "vendor", ".dockerignore"])
      await symlink(resolve(import.meta.dirname, "../../..", path), join(directory, path));
    await writeFile(process.env.FLEET_NETWORK_FILE, "devices:\n  sandbox:\n    kind: docker\n    port: 4782\n    desktop_port: 4783\n    url: http://127.0.0.1:4782\n");
    drivers.docker.destroy = async (_device, context) => {
      assert.deepEqual(context.args, []);
      calls.push("destroy");
    };
    drivers.docker.up = async () => { calls.push("up"); };
    await deviceCommand(["edit", "sandbox", "--desktop-port", "4784"]);
    assert.deepEqual(calls, ["destroy", "up"]);
    await deviceCommand(["edit", "sandbox", "--port", "4785"]);
    let config = parseNetworkConfig(await readFile(process.env.FLEET_NETWORK_FILE, "utf8"));
    assert.equal(config.devices.sandbox!.url, "http://127.0.0.1:4785");
    await deviceCommand(["edit", "sandbox", "--url", "https://proxy.example"]);
    await deviceCommand(["edit", "sandbox", "--port", "4786"]);
    config = parseNetworkConfig(await readFile(process.env.FLEET_NETWORK_FILE, "utf8"));
    assert.equal(config.devices.sandbox!.url, "https://proxy.example");
    assert.deepEqual(calls, ["destroy", "up", "destroy", "up", "destroy", "up"]);
  } finally {
    Object.assign(drivers.docker, original);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test("local rotation restarts its managed service and stores the replacement token", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-rotate-"));
  const keys = ["PATH", "HOME", "XDG_CONFIG_HOME", "FLEET_TEST_SUDO_LOG"] as const;
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  const registry = new NetworkRegistry(join(directory, "network.sqlite"));
  try {
    const bin = join(directory, "bin");
    const coreHome = join(directory, "core");
    const log = join(directory, "sudo.log");
    await mkdir(bin);
    await mkdir(coreHome);
    // The user-unit restart must be stubbed: a live manager would otherwise
    // restart the operator's real core during tests.
    await writeFile(join(bin, "systemctl"), `#!/usr/bin/env node
require("node:fs").appendFileSync(process.env.FLEET_TEST_SUDO_LOG, process.argv.slice(2).join(" ") + "\\n");
if (process.argv[2] !== "--user" || !["restart", "enable", "daemon-reload"].includes(process.argv[3] ?? "")) {
  throw new Error("Unexpected non-user service operation: " + process.argv.slice(2).join(" "));
}
`, { mode: 0o700 });
    const originalToken = `fleet_${"c".repeat(43)}`;
    await writeFile(join(coreHome, "backend.env"), `FLEET_TOKEN=${originalToken}\nFLEET_PROVIDER=faux\n`);
    process.env.HOME = directory;
    process.env.XDG_CONFIG_HOME = join(directory, ".config");
    process.env.PATH = `${bin}:${saved.get("PATH") ?? ""}`;
    process.env.FLEET_TEST_SUDO_LOG = log;
    const config = parseNetworkConfig(`devices:\n  workstation:\n    kind: local\n    service: systemd\n    home_dir: ${coreHome}\n    start_dirs: [${join(directory, "work")}]\n`, join(directory, "fleet-network.yaml"));
    await drivers.local.rotate!(config.devices.workstation!, { config, registry, args: [], log: () => {} });
    const replacement = registry.get("workstation")!.token;
    assert.ok(replacement);
    assert.notEqual(replacement, originalToken);
    assert.ok((await readFile(join(coreHome, "backend.env"), "utf8")).includes(`FLEET_TOKEN=${replacement}`));
    const calls = (await readFile(log, "utf8")).trim().split("\n");
    assert.ok(calls.some((c) => c === "--user restart meall-fleet-backend"), calls.join(" | "));
  } finally {
    registry.close();
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test("rewriting managed environment retains the provider, data directory and unrelated settings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-env-preserve-"));
  const home = join(directory, "core");
  const savedHome = process.env.HOME;
  const registry = new NetworkRegistry(join(directory, "network.sqlite"));
  try {
    process.env.HOME = directory;
    await mkdir(home);
    const token = `fleet_${"b".repeat(43)}`;
    await writeFile(join(home, "backend.env"), [
      `FLEET_TOKEN=${token}`,
      "FLEET_PROVIDER=openai-codex",
      "FLEET_DATA_DIR=/retained/data",
      "CUSTOM_SETTING=keep",
      "FLEET_HOST=old-host",
      "",
    ].join("\n"));
    const config = parseNetworkConfig(JSON.stringify({
      devices: { workstation: { kind: "local", home_dir: home, start_dirs: [join(directory, "work")] } },
    }), join(directory, "fleet-network.yaml"));
    await drivers.local.env!(config.devices.workstation, { config, registry, args: [], log: () => {} });
    const env = await readFile(join(home, "backend.env"), "utf8");
    assert.ok(env.includes(`FLEET_TOKEN=${token}\n`));
    assert.ok(env.includes("FLEET_PROVIDER=openai-codex\n"));
    assert.ok(env.includes("FLEET_DATA_DIR=/retained/data\n"));
    assert.ok(env.includes("CUSTOM_SETTING=keep\n"));
    assert.ok(env.includes("FLEET_HOST=127.0.0.1\n"));
    assert.ok(!env.includes("FLEET_PROVIDER=faux"));
  } finally {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    registry.close();
    await rm(directory, { recursive: true, force: true });
  }
});
