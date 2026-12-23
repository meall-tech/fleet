import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { resolveCheckoutRoot, missingSourceDeployInputs, requireSourceDeployInputs } from "../src/node/source-checkout.js";
import { drivers } from "../src/node/drivers.js";
import { parseNetworkConfig } from "../src/node/config.js";
import { NetworkRegistry } from "../src/node/registry.js";

async function sourceTree(root: string) {
  for (const path of [
    "apps/fleet-backend/package.json", "apps/fleet-backend/package-lock.json",
    "apps/fleet-backend/src/main.ts", "apps/fleet-sdk/package.json", "apps/fleet-sdk/package-lock.json",
  ]) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), "{}");
  }
  await mkdir(join(root, "apps/fleet-sdk/src"), { recursive: true });
  await mkdir(join(root, "apps/proactive-dpi-demo/mock-repo-template"), { recursive: true });
}

test("checkout discovery uses launch/config ancestors and an explicit root without guessing siblings", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-checkout-root-"));
  const root = join(dir, "checkout");
  const other = join(dir, "other-checkout");
  const invocation = join(dir, "invocation");
  try {
    await sourceTree(root);
    await sourceTree(other);
    await mkdir(invocation);
    const nested = join(root, "apps/fleet-web/apps/fleet-web-hub");
    await mkdir(nested, { recursive: true });
    const externalConfig = join(invocation, "fleet-network.yaml");
    assert.equal(resolveCheckoutRoot(root, externalConfig), root);
    assert.equal(resolveCheckoutRoot(nested, externalConfig), root);
    assert.equal(resolveCheckoutRoot(invocation, join(root, "config/nested/network.yaml")), root);
    assert.equal(resolveCheckoutRoot(nested, join(other, "fleet-network.yaml")), root);
    assert.equal(resolveCheckoutRoot(invocation, externalConfig), undefined);
    assert.equal(resolveCheckoutRoot(invocation, externalConfig, root), root);
    assert.equal(resolveCheckoutRoot(invocation, join(other, "fleet-network.yaml"), "../checkout"), root);
    for (const invalid of ["", " ", "\0", invocation, nested])
      assert.throws(() => resolveCheckoutRoot(invocation, externalConfig, invalid), /FLEET_CHECKOUT_ROOT/);
    await rm(join(root, "apps/fleet-sdk/package.json"));
    await mkdir(join(root, "apps/fleet-sdk/package.json"));
    assert.throws(() => resolveCheckoutRoot(invocation, externalConfig, root), /FLEET_CHECKOUT_ROOT/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("source preflight checks service templates and rejects files in place of source directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "fleet-source-inputs-"));
  try {
    await sourceTree(root);
    assert.deepEqual(missingSourceDeployInputs(root), []);
    assert.throws(() => requireSourceDeployInputs(root, "systemd"), /fleet-backend-user\.service/);
    assert.throws(() => requireSourceDeployInputs(root, "launchd"), /fleet-backend\.plist/);
    await mkdir(join(root, "apps/fleet-backend/deploy"));
    await writeFile(join(root, "apps/fleet-backend/deploy/fleet-backend-user.service"), "unit");
    assert.doesNotThrow(() => requireSourceDeployInputs(root, "systemd"));
    const template = join(root, "apps/proactive-dpi-demo/mock-repo-template");
    await rm(template, { recursive: true });
    await writeFile(template, "not a directory");
    assert.throws(() => requireSourceDeployInputs(root, "systemd"), /mock-repo-template/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("exe.dev provisioning and source update fail preflight before invoking SSH", async () => {
  const root = await mkdtemp(join(tmpdir(), "fleet-source-no-side-effects-"));
  const registry = new NetworkRegistry(join(root, "network.sqlite"));
  const savedPath = process.env.PATH;
  try {
    await sourceTree(root);
    const bin = join(root, "bin");
    const calls = join(root, "calls");
    await mkdir(bin);
    await writeFile(calls, "");
    await writeFile(join(bin, "ssh"), `#!/bin/sh\nprintf 'ssh\\n' >> '${calls}'\nexit 1\n`, { mode: 0o700 });
    process.env.PATH = `${bin}:${savedPath}`;
    const config = { ...parseNetworkConfig("devices:\n  vm:\n    kind: exe-dev\n    vm: preflight-vm\n"), root };
    const context = { config, registry, args: [], log() {} };
    for (const verb of ["up", "update"] as const)
      await assert.rejects(drivers["exe-dev"][verb]!(config.devices.vm!, context), /source deployment files are missing:.*fleet-backend-user\.service/);
    assert.equal(await readFile(calls, "utf8"), "");
    assert.equal(registry.get("vm"), undefined);
  } finally {
    if (savedPath === undefined) delete process.env.PATH; else process.env.PATH = savedPath;
    registry.close();
    await rm(root, { recursive: true, force: true });
  }
});
