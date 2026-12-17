import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildPack } from "../../../apps/fleet-backend/scripts/build-pack.js";
import { readPackArchive } from "../../../apps/fleet-backend/src/pack-validation.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const packDir = path.join(repoRoot, "packs/kanban");

/** Importing the backend entry must never fail: this catches the #164 `randomUUID` misimport at activation time. */
test("backend entry source imports cleanly and exposes the registration API", async () => {
  const entry = await import("../backend/index.js");
  assert.equal(typeof entry.register, "function");
  assert.equal(typeof entry.readBoard, "function");
  assert.equal(typeof entry.writeBoard, "function");
});

describe("built backend/index.mjs from the pack archive", () => {
  let temp: string;
  let archivePath: string;

  before(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), "kanban-activation-"));
    archivePath = path.join(temp, "fleet-kanban.zip");
    await buildPack(packDir, archivePath);
  });

  after(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  test("archive builds and its backend entry loads on Node with no SyntaxError", async () => {
    const files = readPackArchive(await readFile(archivePath));
    const built = files.get("backend/index.mjs");
    assert.ok(built, "archive must contain backend/index.mjs");
    const mjsPath = path.join(temp, "index.mjs");
    await writeFile(mjsPath, built);
    const mod = await import(mjsPath);
    assert.equal(typeof mod.register, "function");
  });

  test("register() wires the HTTP router and session tools against a temp data dir", async () => {
    const mod = await import(path.join(temp, "index.mjs"));
    const dataDir = path.join(temp, "data");
    const routes: Map<string, Array<unknown>> = new Map();
    const host: any = { dataDir, router: { get: (p: string, h: unknown) => routes.set(`GET ${p}`, [h]), post: (p: string, h: unknown) => routes.set(`POST ${p}`, [h]), delete: (p: string, h: unknown) => routes.set(`DELETE ${p}`, [h]) } };
    const runtime = await mod.register(host, {});
    assert.ok(runtime.session, "runtime must expose session registration");
    const context = await runtime.session({}, {});
    const extension = context.extensions?.[0]?.extension;
    assert.equal(extension.name, "fleet.kanban");
    const names = extension.tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, ["kanban_add", "kanban_list", "kanban_move", "kanban_remove", "kanban_update"]);
    // Integration: add a task through the registered tool path and observe a persisted board with a generated id.
    const add = extension.tools.find((t: { name: string }) => t.name === "kanban_add");
    await add.execute({ title: "Bundle regression" });
    const board = JSON.parse(await readFile(path.join(dataDir, "kanban.json"), "utf8"));
    assert.match(board.tasks[0].id, /^task-[0-9a-f-]{36}$/);
    assert.equal(board.tasks[0].title, "Bundle regression");
    assert.equal(routes.size, 5);
  });
});

/** Static guard: every named import from a node: builtin in tracked pack sources must be a real export (issue #164). */
test("no named import claims exports a node: builtin does not provide", async () => {
  const packsRoot = path.join(repoRoot, "packs");
  const bad: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const name of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, name.name);
      if (name.isDirectory()) {
        if (name.name === "node_modules" || name.name === "dist") continue;
        await walk(full);
      } else if (/\.(ts|mts|mjs|js)$/.test(name.name)) {
        const source = await readFile(full, "utf8");
        for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*["'](node:[a-z_]+)["']/g)) {
          const { builtinModules } = await import("node:module");
          const builtin = match[2].slice("node:".length);
          const mod = await import(match[2]).catch(() => null);
          const real = new Set<string>(builtinModules);
          for (const key of Object.keys(mod ?? {})) real.add(key);
          for (const spec of match[1].split(",").map((s) => s.trim()).filter(Boolean)) {
            const named = spec.split(/\s+as\s+/)[0].trim();
            if (!named.startsWith("type ") && !real.has(named)) bad.push(`${path.relative(repoRoot, full)}: ${named} from ${match[2]}`);
          }
        }
      }
    }
  };
  for (const pack of await readdir(packsRoot, { withFileTypes: true })) {
    if (pack.isDirectory()) await walk(path.join(packsRoot, pack.name));
  }
  assert.deepEqual(bad, []);
});
