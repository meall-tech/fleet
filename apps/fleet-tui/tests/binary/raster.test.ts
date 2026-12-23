import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { assertRasterResult, rasterCases, type RasterResult } from "../raster-cases.ts";

const exec = promisify(execFile);
const tuiDir = fileURLToPath(new URL("../..", import.meta.url));

test("standalone TUI decodes and displays all raster formats without node_modules or source", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "fleet-binary-raster-"));
  try {
    const binary = join(root, "fleet-raster");
    await exec("bun", ["build", "--compile", "tests/binary/raster.fixture.ts", `--outfile=${binary}`], { cwd: tuiDir, timeout: 60_000 });
    const sandbox = join(root, "empty");
    await mkdir(sandbox);
    const inputs = await rasterCases();
    const child = spawn(binary, [], { cwd: sandbox, env: { HOME: root, PATH: "/usr/bin:/bin" }, stdio: ["pipe", "pipe", "pipe"], timeout: 30_000 });
    const output: Buffer[] = [], errors: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
    const exited = once(child, "close");
    child.stdin.once("error", (error) => { errors.push(Buffer.from(error.message)); child.kill(); });
    child.stdin.end(JSON.stringify(inputs.map((input) => ({ data: input.bytes?.toString("base64"), allocate: input.allocate, mimeType: input.mimeType }))));
    const [code, signal] = await exited;
    assert.equal(code, 0, `Raster binary failed (${code ?? signal}): ${Buffer.concat(errors)}`);
    const results: RasterResult[] = JSON.parse(Buffer.concat(output).toString());
    assert.equal(results.length, inputs.length);
    for (let index = 0; index < inputs.length; index++) await t.test(inputs[index].name, async () => {
      await assertRasterResult(inputs[index], results[index]);
      if (!inputs[index].error) assert.equal(results[index].rendered, true, "production preview must emit a kitty image");
    });
  } finally { await rm(root, { recursive: true, force: true }); }
});
