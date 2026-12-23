import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

const exec = promisify(execFile);
const backendDir = fileURLToPath(new URL("../..", import.meta.url));

// Deliberately separate from npm test: this must compile and execute a native
// binary, not import the source with tsx (which can resolve OAuth files on disk).
test("standalone backend resolves OAuth, Bedrock inference, and bundled metadata without source files or node_modules", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "fleet-binary-oauth-"));
  try {
    const binary = join(root, "fleet-oauth");
    await exec("bun", ["build", "--compile", "tests/binary/oauth.fixture.ts", `--outfile=${binary}`], {
      cwd: backendDir,
      timeout: 60_000,
    });
    const sandbox = join(root, "empty");
    await mkdir(sandbox);
    for (const scenario of ["fresh", "expired", "near-expiry", "failed-refresh", "login", "bedrock", "bedrock-error", "pack-metadata"]) {
      await t.test(scenario, async () => {
        // No real credentials, provider env, checkout cwd, or node_modules.
        await exec(binary, [scenario], {
          cwd: sandbox,
          env: { HOME: root, PATH: "/usr/bin:/bin" },
          timeout: 15_000,
        });
      });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
