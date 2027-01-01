import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { drivers } from "../src/node/drivers.js";
import { parseNetworkConfig } from "../src/node/config.js";
import { NetworkRegistry } from "../src/node/registry.js";

test("an incomplete sandbox installation cannot remove a running Docker core during update", async () => {
  const root = await mkdtemp(join(tmpdir(), "fleet-incomplete-build-"));
  const bin = join(root, "bin");
  const state = join(root, "container-state");
  const registry = new NetworkRegistry(join(root, "network.sqlite"));
  const saved = { PATH: process.env.PATH, FLEET_CONTAINER_STATE: process.env.FLEET_CONTAINER_STATE };
  try {
    await mkdir(bin);
    await writeFile(state, "running");
    await writeFile(join(bin, "docker"), `#!/bin/sh
case "$1" in
  inspect) printf 'managed\\n' ;;
  rm) rm "$FLEET_CONTAINER_STATE" ;;
esac
`, { mode: 0o700 });
    process.env.PATH = `${bin}:${saved.PATH}`;
    process.env.FLEET_CONTAINER_STATE = state;
    const config = { ...parseNetworkConfig("devices:\n  managed:\n    kind: docker\n"), root, sourceRoot: root };
    await assert.rejects(drivers.docker.update!(config.devices.managed!, {
      config, registry, args: [], log() {},
    }), /build files are missing:.*vendor\/tuxee\/go\.mod/);
    assert.equal(await readFile(state, "utf8"), "running");
  } finally {
    registry.close();
    for (const key of ["PATH", "FLEET_CONTAINER_STATE"] as const) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
    await rm(root, { recursive: true, force: true });
  }
});
