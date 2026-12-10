// #127 regression tests: machine icon descriptor catalog, registry round-trip
// with migration, config-file parsing/sync and the wire type. Non-browser.
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEVICE_ICONS,
  DEVICE_ICON_NAMES,
  deviceIconLabel,
  isDeviceIcon,
  normalizeDeviceIcon,
} from "../src/icons.js";
import { parseNetworkConfig, syncConfigToRegistry } from "../src/node/config.js";
import { NetworkRegistry, toPublic } from "../src/node/registry.js";

test("icon catalog: unique kebab-case descriptors with labels and descriptions", () => {
  const names = DEVICE_ICONS.map((icon) => icon.name);
  assert.equal(new Set(names).size, names.length, "no duplicate descriptors");
  for (const icon of DEVICE_ICONS) {
    assert.match(icon.name, /^[a-z][a-z0-9-]*$/, `${icon.name} is a stable descriptor`);
    assert.ok(icon.label.length > 1, `${icon.name} has a display label`);
    assert.ok(icon.description.length > 5, `${icon.name} documents what it suits`);
  }
  assert.deepEqual(DEVICE_ICON_NAMES, names);
  // the two marks DeviceIcon.vue hardcodes stay supported
  assert.ok(isDeviceIcon("exe") && isDeviceIcon("apple"));
  assert.ok(!isDeviceIcon("nonsense") && !isDeviceIcon("") && !isDeviceIcon(null));
});

test("normalizeDeviceIcon: empty/absent → null, valid → trimmed, unknown throws", () => {
  assert.equal(normalizeDeviceIcon(undefined), null);
  assert.equal(normalizeDeviceIcon(null), null);
  assert.equal(normalizeDeviceIcon(""), null);
  assert.equal(normalizeDeviceIcon("  "), null);
  assert.equal(normalizeDeviceIcon(" laptop "), "laptop");
  assert.throws(() => normalizeDeviceIcon("no-such-icon"), /must be one of/);
  assert.throws(() => normalizeDeviceIcon(7), /must be a string/);
  assert.equal(deviceIconLabel("hard-drive"), "Storage");
  assert.equal(deviceIconLabel("legacy-value"), "legacy-value");
  assert.equal(deviceIconLabel(null), "Automatic");
});

test("registry round-trip: store, keep, clear and reject icon descriptors", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-icon-"));
  const reg = new NetworkRegistry(join(dir, "network.sqlite"));
  try {
    const row = reg.upsert({
      id: "nas",
      name: "NAS",
      kind: "url",
      url: "http://nas.local:4780",
      icon: "hard-drive",
    });
    assert.equal(row.icon, "hard-drive");
    // undefined keeps the stored descriptor (driver-driven upserts)
    reg.upsert({ id: "nas", url: "http://nas.local:4780" });
    assert.equal(reg.get("nas")!.icon, "hard-drive");
    // null clears it
    reg.upsert({ id: "nas", url: "http://nas.local:4780", icon: null });
    assert.equal(reg.get("nas")!.icon, null);
    // unknown values are rejected at the boundary
    assert.throws(() => reg.upsert({ id: "nas", url: "http://nas.local:4780", icon: "nope" }), /must be one of/);
    assert.throws(() => reg.setIcon("nas", "nope" as never), /must be one of/);
    reg.setIcon("nas", "database");
    assert.equal(reg.get("nas")!.icon, "database");
    reg.setIcon("nas", null);
    assert.equal(reg.get("nas")!.icon, null);
    assert.throws(() => reg.setIcon("ghost", "box"), /Unknown device/);
    // the wire type carries the descriptor
    reg.setIcon("nas", "router");
    assert.equal(toPublic(reg.get("nas")!).icon, "router");
    reg.setIcon("nas", null);
    assert.equal(toPublic(reg.get("nas")!).icon, null);
    assert.equal(toPublic(reg.get("nas")!).hasToken, false);
  } finally {
    reg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("legacy registries gain the icon column without losing rows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-icon-migrate-"));
  const path = join(dir, "network.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE devices(
    id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('local','ssh','url')),
    url TEXT NOT NULL,token TEXT,source TEXT NOT NULL DEFAULT 'ui' CHECK(source IN ('config','ui')),
    position INTEGER NOT NULL DEFAULT 0,device_uid TEXT,last_status TEXT NOT NULL DEFAULT 'checking',last_error TEXT,
    last_seen_at INTEGER,last_info_json TEXT,last_tree_json TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE ui_state(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL);
    INSERT INTO devices(id,name,kind,url,created_at,updated_at) VALUES('old','Old','url','http://old',1,1);`);
  db.close();
  const reg = new NetworkRegistry(path);
  try {
    const legacy = reg.get("old")!;
    assert.equal(legacy.icon, null);
    assert.equal(toPublic(legacy).icon, null);
    reg.upsert({ id: "old", name: "Old", kind: "url", url: "http://old", icon: "server" });
    assert.equal(reg.get("old")!.icon, "server");
  } finally {
    reg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("fleet-network.yaml devices accept icon; sync stores it and removal clears it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-icon-config-"));
  const file = join(dir, "fleet-network.yaml");
  const registry = new NetworkRegistry(join(dir, "network.sqlite"));
  try {
    await writeFile(
      file,
      `defaults:\n  port: 4780\ndevices:\n  vault:\n    kind: url\n    url: http://vault.local:4780\n    icon: database\n  plain:\n    kind: url\n    url: http://plain.local:4780\n`,
    );
    const config = parseNetworkConfig(
      `devices:\n  vault:\n    kind: url\n    url: http://vault.local:4780\n    icon: database\n  plain:\n    kind: url\n    url: http://plain.local:4780\n`,
      file,
    );
    assert.equal(config.devices.vault!.icon, "database");
    assert.equal(config.devices.plain!.icon, undefined);
    syncConfigToRegistry(config, registry);
    assert.equal(registry.get("vault")!.icon, "database");
    assert.equal(registry.get("plain")!.icon, null);
    // removing the field from the YAML clears the stored descriptor on re-sync
    const updated = parseNetworkConfig(
      `devices:\n  vault:\n    kind: url\n    url: http://vault.local:4780\n  plain:\n    kind: url\n    url: http://plain.local:4780\n`,
      file,
    );
    syncConfigToRegistry(updated, registry);
    assert.equal(registry.get("vault")!.icon, null);
    // unknown legacy descriptor values parse without failing
    const legacy = parseNetworkConfig(
      `devices:\n  vault:\n    kind: url\n    url: http://vault.local:4780\n    icon: old-mark\n`,
      file,
    );
    assert.equal(legacy.devices.vault!.icon, "old-mark");
    assert.throws(
      () => parseNetworkConfig(`devices:\n  vault:\n    kind: url\n    url: http://v\n    icon: 3\n`, file),
      /icon/,
    );
  } finally {
    registry.close();
    await rm(dir, { recursive: true, force: true });
  }
});
