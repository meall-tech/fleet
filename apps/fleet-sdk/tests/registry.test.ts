import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NetworkRegistry, toPublic } from "../src/node/registry.js";

const token = "fleet_" + "x".repeat(40);

test("registry CRUD, validation, token privacy, uid learning and UI state", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-reg-"));
  const reg = new NetworkRegistry(join(dir, "network.sqlite"));
  try {
    assert.equal((await stat(join(dir, "network.sqlite"))).mode & 0o777, 0o600);
    assert.throws(() => reg.upsert({ id: "Bad Id", url: "http://x" }), /Device id/);
    assert.throws(() => reg.upsert({ id: "a", url: "ftp://x" }), /http or https/);
    assert.throws(() => reg.upsert({ id: "a", url: "http://x", token: "short" }), /32 characters/);
    const row = reg.upsert({ id: "box", name: "Box", kind: "ssh", url: "http://box.local:4780/", token, source: "config" });
    assert.equal(row.url, "http://box.local:4780");
    assert.equal(row.token, token);
    // undefined token keeps it, a config device refuses UI edits
    reg.upsert({ id: "box", name: "Box 2", kind: "ssh", url: "http://box.local:4780", source: "config" });
    assert.equal(reg.get("box")!.token, token);
    assert.throws(() => reg.upsert({ id: "box", url: "http://elsewhere", source: "ui" }), /fleet-network.yaml/);
    const pub = toPublic(reg.get("box")!);
    assert.equal(pub.hasToken, true);
    assert.equal("token" in pub, false);
    assert.equal(JSON.stringify(pub).includes(token), false);
    reg.learnUid("box", "uid-1");
    reg.learnUid("box", "uid-2");
    assert.equal(reg.get("box")!.deviceUid, "uid-1");
    // changing the URL forgets identity and caches
    reg.recordStatus("box", { status: "online", tree: { uid: "uid-1", name: "box", sessions: [], at: 1 }, seenAt: 5 });
    reg.upsert({ id: "box", kind: "ssh", url: "http://box2.local:4780", source: "config" });
    assert.equal(reg.get("box")!.deviceUid, null);
    assert.equal(reg.get("box")!.lastTree, null);
    reg.upsert({ id: "ad-hoc", url: "https://example.test", token, source: "ui" });
    reg.pruneConfig([]);
    assert.deepEqual(reg.list().map((d) => d.id), ["ad-hoc"]);
    reg.uiSet("tree.expanded", ["a", "b"]);
    assert.deepEqual(reg.uiGet("tree.expanded"), ["a", "b"]);
  } finally {
    reg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("existing registries migrate the kind constraint without losing rows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-reg-migrate-"));
  const path = join(dir, "network.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE devices(
    id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('local','ssh','exe-dev','url')),
    url TEXT NOT NULL,token TEXT,source TEXT NOT NULL DEFAULT 'ui' CHECK(source IN ('config','ui')),
    position INTEGER NOT NULL DEFAULT 0,device_uid TEXT,last_status TEXT NOT NULL DEFAULT 'checking',last_error TEXT,
    last_seen_at INTEGER,last_info_json TEXT,last_tree_json TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE ui_state(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL);
    INSERT INTO devices(id,name,kind,url,created_at,updated_at) VALUES('old','Old','url','http://old',1,1);`);
  db.close();
  const reg = new NetworkRegistry(path);
  try {
    assert.equal(reg.get("old")?.url, "http://old");
    assert.equal(reg.upsert({ id: "sandbox", kind: "docker", url: "http://127.0.0.1:4782" }).kind, "docker");
  } finally {
    reg.close();
    await rm(dir, { recursive: true, force: true });
  }
});
