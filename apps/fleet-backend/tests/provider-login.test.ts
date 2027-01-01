import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { SqliteCredentialStore } from "../src/credential-store.js";

test("OpenRouter API-key login accepts hidden input and persists the credential", { timeout: 10_000 }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "fleet-provider-login-"));
  const key = "sk-or-test-provider-login-key";
  let credentials: SqliteCredentialStore | undefined;
  let child: ReturnType<typeof spawn> | undefined;
  try {
    child = spawn(process.execPath, ["--import", "tsx", "scripts/provider-login.ts", "openrouter", "api_key"], {
      cwd: resolve(import.meta.dirname, ".."),
      env: {
        ...process.env,
        FLEET_HOME: home,
        FLEET_ENV_FILE: join(home, "missing.env"),
        FLEET_TOKEN: "test-fleet-token-at-least-32-characters",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    child.stdout?.on("data", (chunk) => (output += chunk));
    child.stderr?.on("data", (chunk) => (output += chunk));
    t.after(() => child?.kill("SIGKILL"));
    child.stdin?.end(`${key}\n`);
    const [code] = await new Promise<[number | null, NodeJS.Signals | null]>((resolveExit, reject) => {
      child?.once("error", reject);
      child?.once("close", (exitCode, signal) => resolveExit([exitCode, signal]));
    });
    assert.equal(code, 0, output);
    assert.match(output, /OpenRouter credentials saved privately/);

    credentials = new SqliteCredentialStore(join(home, "auth", "credentials.sqlite"));
    assert.deepEqual(await credentials.read("openrouter"), { type: "api_key", key });
  } finally {
    credentials?.close();
    child?.kill("SIGKILL");
    await rm(home, { recursive: true, force: true });
  }
});

for (const input of ["", "sk-or-test-key-without-newline"]) {
  test(`API-key input handles EOF ${input ? "after key" : "without key"} without hanging`, { timeout: 10_000 }, async () => {
    const home = await mkdtemp(join(tmpdir(), "fleet-provider-eof-"));
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/provider-login.ts", "openrouter", "api_key"], {
      cwd: resolve(import.meta.dirname, ".."),
      env: {
        ...process.env,
        FLEET_HOME: home,
        FLEET_ENV_FILE: join(home, "missing.env"),
        FLEET_TOKEN: "test-fleet-token-at-least-32-characters",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    try {
      child.stdin.end(input);
      const code = await new Promise<number | null>((done, reject) => {
        child.once("error", reject);
        child.once("close", done);
      });
      assert.equal(code, input ? 0 : 1, output);
      assert.ok(!input || !output.includes(input), "credential must never be echoed");
      if (!input) assert.match(output, /Input ended before a credential was supplied/);
    } finally {
      child.kill("SIGKILL");
      await rm(home, { recursive: true, force: true });
    }
  });
}
