import assert from "node:assert/strict";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import { parse } from "yaml";

const execute = promisify(execFile);
const sdk = dirname(dirname(fileURLToPath(import.meta.url)));
const launcher = join(sdk, "../../fleet");

test("launcher bootstraps first URL device and transfers its network from caller-relative paths", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-cli-"));
  const token = `fleet_${"b".repeat(43)}`;
  const server = createServer((request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ name: "external", uid: "external-test", models: [] }));
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await writeFile(join(directory, "token"), token, { mode: 0o600 });
    await writeFile(join(directory, "passphrase"), "a long test passphrase\n", { mode: 0o600 });
    const env = { ...process.env, FLEET_HOME: join(directory, "home"), FLEET_NETWORK_FILE: join(directory, "fleet-network.yaml") };
    const added = await execute(launcher, ["device", "add", "url", "external", "--url", `http://127.0.0.1:${address.port}`, "--token-file", "token"], { cwd: directory, env });
    assert.match(added.stdout, /existing core attached/);
    const listed = await execute(launcher, ["device", "edit", "external", "--name", "External core"], { cwd: directory, env });
    assert.match(listed.stdout, /Updated external/);
    await execute(launcher, ["network", "export", "network.fleetbundle", "--passphrase-file", "passphrase"], { cwd: directory, env });
    const destination = join(directory, "imported");
    await mkdir(destination);
    await execute(launcher, ["network", "import", "../network.fleetbundle", "--passphrase-file", "../passphrase"], {
      cwd: destination,
      env: { ...env, FLEET_HOME: join(destination, "home"), FLEET_NETWORK_FILE: join(destination, "fleet-network.yaml") },
    });
    const imported = parse(await readFile(join(destination, "fleet-network.yaml"), "utf8"));
    assert.equal(imported.devices.external.name, "External core");
  } finally {
    await promisify(server.close.bind(server))();
    await rm(directory, { recursive: true, force: true });
  }
});

test("core launcher resolves configured SSH paths, service manager and provider aliases", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-core-cli-"));
  try {
    const bin = join(directory, "bin");
    const log = join(directory, "ssh.log");
    await mkdir(bin);
    await writeFile(join(bin, "ssh"), `#!/bin/sh
printf '%s\\n' "$@" > "$FLEET_TEST_SSH_LOG"
printf '{"providers":[]}\\n'
`, { mode: 0o700 });
    await writeFile(join(directory, "fleet-network.yaml"), `devices:
  worker:
    kind: ssh
    ssh: operator@actual-host.example
    service: launchd
    url: https://api.example
    code_dir: ~/custom code
    home_dir: ~/private core
  external:
    kind: url
    url: https://external.example
`);
    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      FLEET_HOME: join(directory, "client"),
      FLEET_NETWORK_FILE: join(directory, "fleet-network.yaml"),
      FLEET_TEST_SSH_LOG: log,
    };
    const providers = await execute(launcher, ["core", "providers", "worker", "--json"], { cwd: directory, env });
    assert.deepEqual(JSON.parse(providers.stdout), { providers: [] });
    let invocation = await readFile(log, "utf8");
    assert.match(invocation, /operator@actual-host\.example/);
    assert.match(invocation, /custom code/);
    assert.match(invocation, /private core/);
    assert.match(invocation, /provider:status -- --json/);
    assert.doesNotMatch(invocation, /cd ~\/fleet|ssh worker/);

    await execute(launcher, ["core", "status", "worker"], { cwd: directory, env });
    invocation = await readFile(log, "utf8");
    assert.match(invocation, /launchctl print/);
    assert.doesNotMatch(invocation, /systemctl/);

    await execute(launcher, ["core", "login", "worker", "codex", "oauth"], { cwd: directory, env });
    invocation = await readFile(log, "utf8");
    assert.match(invocation, /provider:login -- 'openai-codex' 'oauth'/);
    assert.match(invocation, /FLEET_PROVIDER/);
    assert.match(invocation, /launchctl kickstart/);
    await assert.rejects(execute(launcher, ["core", "providers", "external"], { cwd: directory, env }), /URL-managed/);
    await assert.rejects(execute(launcher, ["core", "status", "missing"], { cwd: directory, env }), /Unknown core/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
