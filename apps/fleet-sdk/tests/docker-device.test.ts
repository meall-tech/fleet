import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { desktopPasswordMount, desktopSecretPath } from "../src/node/docker-device.js";

const syntheticPassword = "fixture_desktop_password_123456";

test("Docker recreation automatically reuses only the target device desktop secret", async () => {
  const home = await mkdtemp(join(tmpdir(), "fleet-desktop-secret-"));
  const savedHome = process.env.FLEET_HOME;
  try {
    process.env.FLEET_HOME = home;
    await mkdir(join(home, "desktop-secrets"));
    const fleetDevSecret = desktopSecretPath("fleet-dev");
    const otherSecret = desktopSecretPath("other-device");
    await writeFile(fleetDevSecret, syntheticPassword, { mode: 0o600 });
    await writeFile(otherSecret, "other_synthetic_password_value", { mode: 0o600 });

    const args = desktopPasswordMount("fleet-dev");
    assert.deepEqual(args, [
      "--mount",
      `type=bind,src=${resolve(fleetDevSecret)},dst=/run/fleet-desktop-password,readonly`,
      "--env",
      "ROOT_PASSWORD_FILE=/run/fleet-desktop-password",
    ]);
    assert.equal(args.join(" ").includes(syntheticPassword), false, "secret contents stay out of command diagnostics");
    assert.equal(args.join(" ").includes(resolve(otherSecret)), false, "another device cannot replace the target secret");
  } finally {
    if (savedHome === undefined) delete process.env.FLEET_HOME;
    else process.env.FLEET_HOME = savedHome;
    await rm(home, { recursive: true, force: true });
  }
});

test("desktop password mount remains stable across deployment and restart selection", async () => {
  const home = await mkdtemp(join(tmpdir(), "fleet-desktop-restart-"));
  const savedHome = process.env.FLEET_HOME;
  try {
    process.env.FLEET_HOME = home;
    await mkdir(join(home, "desktop-secrets"));
    const secret = desktopSecretPath("fleet-dev");
    await writeFile(secret, syntheticPassword, { mode: 0o600 });

    const beforeDeployment = desktopPasswordMount("fleet-dev");
    const afterDeploymentRestart = desktopPasswordMount("fleet-dev");
    assert.deepEqual(afterDeploymentRestart, beforeDeployment);
    assert.match(afterDeploymentRestart[1]!, /dst=\/run\/fleet-desktop-password,readonly$/);
    assert.deepEqual(desktopPasswordMount("unmanaged-device"), []);
  } finally {
    if (savedHome === undefined) delete process.env.FLEET_HOME;
    else process.env.FLEET_HOME = savedHome;
    await rm(home, { recursive: true, force: true });
  }
});

test("an explicit provisioning secret remains authoritative", async () => {
  const home = await mkdtemp(join(tmpdir(), "fleet-desktop-explicit-"));
  const savedHome = process.env.FLEET_HOME;
  try {
    process.env.FLEET_HOME = home;
    const explicit = join(home, "synthetic-provisioning-password");
    assert.equal(desktopPasswordMount("fleet-dev", explicit)[1],
      `type=bind,src=${resolve(explicit)},dst=/run/fleet-desktop-password,readonly`);
  } finally {
    if (savedHome === undefined) delete process.env.FLEET_HOME;
    else process.env.FLEET_HOME = savedHome;
    await rm(home, { recursive: true, force: true });
  }
});
