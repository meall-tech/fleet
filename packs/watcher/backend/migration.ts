import { backup, DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PackHost } from "../../../apps/fleet-sdk/src/node/pack-host.js";

type Migration = { version: 1; source: string; root: string; legacyDatabase: boolean; phase: "pending" | "complete" };

/** Snapshot the old WAL database once; retain absolute repository/worktree paths and conversation cwd. */
export async function migrateLegacyState(host: PackHost): Promise<{ root: string }> {
  mkdirSync(host.dataDir, { recursive: true, mode: 0o700 });
  const source = join(host.legacyDataDir, "proactive-ops.sqlite");
  const target = join(host.dataDir, "proactive-ops.sqlite");
  const marker = join(host.dataDir, "legacy-migration.json");
  const legacyRoot = join(host.legacyDataDir, "proactive-ops");
  const privateRoot = join(host.dataDir, "proactive-ops");
  if (resolve(source) === resolve(target)) return { root: legacyRoot };
  let provenance: Migration;
  const persist = (value: Migration) => {
    writeFileSync(`${marker}.tmp`, JSON.stringify(value), { mode: 0o600 });
    renameSync(`${marker}.tmp`, marker);
  };
  if (existsSync(marker)) {
    const saved = JSON.parse(readFileSync(marker, "utf8")) as Partial<Migration>;
    if (saved.version !== 1 || saved.source !== source || typeof saved.legacyDatabase !== "boolean" ||
      (saved.phase !== "pending" && saved.phase !== "complete") || (saved.root !== legacyRoot && saved.root !== privateRoot))
      throw Error("Invalid Proactive migration provenance; refusing to create a second instance");
    provenance = saved as Migration;
  } else {
    if (existsSync(source) && existsSync(target))
      throw Error("Both legacy and private Proactive databases exist; reconcile them before activation");
    const legacyDatabase = existsSync(source);
    provenance = { version: 1, source, root: existsSync(legacyRoot) ? legacyRoot : privateRoot, legacyDatabase, phase: legacyDatabase ? "pending" : "complete" };
    // Record the selected paths atomically before creating a database.
    persist(provenance);
  }
  if (provenance.legacyDatabase && provenance.phase === "complete" && !existsSync(target))
    throw Error("The migrated Proactive database is missing; refusing to reimport stale legacy state");
  if (provenance.legacyDatabase && !existsSync(source) && !existsSync(target))
    throw Error("The migrated Proactive database is missing; refusing an empty replacement");
  if (provenance.root === legacyRoot && !existsSync(legacyRoot))
    throw Error("The legacy Proactive repository is missing; restore its original path before activation");
  if (existsSync(source) && !existsSync(target)) {
    const temporary = `${target}.migrating`;
    rmSync(temporary, { force: true });
    const db = new DatabaseSync(source, { readOnly: true });
    try { await backup(db, temporary); } finally { db.close(); }
    renameSync(temporary, target);
  }
  if (provenance.phase === "pending") {
    provenance.phase = "complete";
    persist(provenance);
  }
  // Never move Git's worktree directory: durable agent configuration and backlinks contain its absolute path.
  return { root: provenance.root };
}
