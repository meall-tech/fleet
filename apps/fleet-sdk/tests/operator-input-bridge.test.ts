import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createConnection } from "node:net";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createOperatorInputBridge } from "../src/node/operator-input-bridge.js";

test("headless Fleet commands receive operator passwords without echoing them", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-input-"));
  const secret = "canary-🔐-påssword-never-print";
  const prompts: string[] = [];
  const bridge = await createOperatorInputBridge({ directory, async ask(prompt, hidden) {
    assert.equal(hidden, true); prompts.push(prompt); return secret;
  } });
  try {
    const names = await readdir(directory);
    assert.equal((await stat(join(directory, names[0]!))).mode & 0o777, 0o600);
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
      import { readHidden } from ${JSON.stringify(resolve("src/node/secret-prompt.ts"))};
      import { createHash } from "node:crypto";
      const password = await readHidden("sudo password for test-host: ");
      console.log(createHash("sha256").update(password).digest("hex"));
    `], { cwd: process.cwd(), env: { ...process.env, ...bridge.env }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "", errors = "";
    child.stdout.on("data", value => output += value);
    child.stderr.on("data", value => errors += value);
    const code = await new Promise<number | null>((done, fail) => { child.once("exit", done); child.once("error", fail); });
    assert.equal(code, 0, errors);
    assert.equal(output.trim(), createHash("sha256").update(secret).digest("hex"));
    assert.ok(!output.includes(secret) && !errors.includes(secret));
    assert.deepEqual(prompts, ["sudo password for test-host: "]);
  } finally {
    await bridge.close();
    assert.deepEqual(await readdir(directory), []);
    await rm(directory, { recursive: true, force: true });
  }
});

test("disconnecting a waiting child cancels its operator request", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fleet-input-"));
  let receive!: (signal: AbortSignal) => void;
  const requested = new Promise<AbortSignal>(resolve => { receive = resolve; });
  const bridge = await createOperatorInputBridge({
    directory,
    ask(_prompt, _secret, signal) {
      receive(signal);
      return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(Error("Cancelled")), { once: true }));
    },
  });
  const child = createConnection(bridge.env.FLEET_OPERATOR_INPUT_SOCKET!);
  try {
    await once(child, "connect");
    child.write(JSON.stringify({ token: bridge.env.FLEET_OPERATOR_INPUT_TOKEN, prompt: "Password", secret: true }) + "\n");
    const signal = await requested;
    const aborted = once(signal, "abort", { signal: AbortSignal.timeout(2000) });
    child.destroy();
    await aborted;
    assert.equal(signal.aborted, true);
  } finally {
    child.destroy();
    await bridge.close();
    await rm(directory, { recursive: true, force: true });
  }
});
