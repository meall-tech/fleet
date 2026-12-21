import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { drivers } from "../src/node/drivers.js";
import { parseNetworkConfig } from "../src/node/config.js";
import { NetworkRegistry } from "../src/node/registry.js";

const exec = promisify(execFile);
for (const service of ["systemd", "launchd"] as const) {
  test(`${service} service runs user-installed commands with the pinned Node and no workspace PATH entries`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "fleet-service-path-"));
    const saved = { HOME: process.env.HOME, PATH: process.env.PATH, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, FLEET_TEST_UNIT: process.env.FLEET_TEST_UNIT };
    const registry = new NetworkRegistry(join(directory, "network.sqlite"));
    try {
      const transport = join(directory, "transport"), pinned = join(directory, "pinned");
      const tools = join(directory, 'user tools & work % "quoted" \\directory');
      const project = join(directory, "project"), capture = join(directory, "installed.service");
      await Promise.all([transport, pinned, tools, project, join(directory, ".nvm")].map(path => mkdir(path, { recursive: true })));
      await symlink(process.execPath, join(pinned, "node"));
      await writeFile(join(directory, ".nvm/nvm.sh"), `nvm() { printf '%s\\n' '${join(pinned, "node")}'; }\n`);
      // A conflicting user-managed Node must not override Fleet's selected runtime.
      await writeFile(join(tools, "node"), "#!/bin/sh\nexit 91\n", { mode: 0o700 });
      await writeFile(join(tools, "project-digest"), `#!/usr/bin/env node
const fs=require('node:fs'),crypto=require('node:crypto');
fs.writeFileSync(process.argv[3],crypto.createHash('sha256').update(fs.readFileSync(process.argv[2])).digest('hex'));
`, { mode: 0o700 });
      // Isolate both service files and service managers from the operator's session.
      await writeFile(join(transport, "sudo"), "#!/bin/sh\nexit 99\n", { mode: 0o700 });
      await writeFile(join(transport, "systemctl"), `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),args=process.argv.slice(2);
if(args[0]!=='--user')throw Error('Unexpected system service operation');
if(args[1]==='daemon-reload'){
  fs.copyFileSync(path.join(process.env.XDG_CONFIG_HOME,'systemd/user/meall-fleet-backend.service'),process.env.FLEET_TEST_UNIT);
}else if(!['enable','restart'].includes(args[1])||args[2]!=='meall-fleet-backend'){
  throw Error('Unexpected user service operation');
}
`, { mode: 0o700 });
      await writeFile(join(transport, "loginctl"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
      await writeFile(join(transport, "launchctl"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
      process.env.HOME = directory;
      process.env.XDG_CONFIG_HOME = join(directory, ".config");
      process.env.PATH = `${transport}:${tools}::.:relative:${dirname(process.execPath)}:${saved.PATH ?? "/usr/bin:/bin"}`;
      process.env.FLEET_TEST_UNIT = capture;
      const root = resolve(import.meta.dirname, "../../..");
      const config = parseNetworkConfig(JSON.stringify({ devices: { workstation: { kind: "local", service } } }), join(root, "fleet-network.yaml"));
      await drivers.local.service!(config.devices.workstation!, { config, registry, args: [], log: () => {} });
      let path: string;
      if (service === "systemd") {
        const unit = await readFile(capture, "utf8");
        const assignment = unit.split("\n").find(line => line.startsWith("Environment=") && line.includes("PATH="))!.slice("Environment=".length);
        const decoded = assignment.startsWith('"') ? JSON.parse(assignment) : assignment;
        path = decoded.slice("PATH=".length).replaceAll("%%", "%");
      } else {
        const plist = await readFile(join(directory, "Library/LaunchAgents/com.meall.fleet.backend.plist"), "utf8");
        path = plist.match(/<key>PATH<\/key><string>([^<]*)<\/string>/)![1]!
          .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
      }
      assert.equal(path.split(":")[0], pinned);
      assert.ok(path.split(":").every(part => part.startsWith("/")));
      const content = "Read a real workspace file through a user-installed CLI.\n";
      await writeFile(join(project, "input.txt"), content);
      await exec("project-digest", ["input.txt", "digest.txt"], { cwd: project, env: { PATH: path, HOME: directory } });
      assert.equal(await readFile(join(project, "digest.txt"), "utf8"), createHash("sha256").update(content).digest("hex"));
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
      registry.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
}
