const { DatabaseSync } = require("node:sqlite");

const [catalogPath, oldDataDir, newDataDir, oldWorkDir, newWorkDir] = process.argv.slice(2);
if (!catalogPath || !oldDataDir || !newDataDir || !oldWorkDir || !newWorkDir) {
  throw new Error("Usage: migrate-fleet-paths.cjs CATALOG OLD_DATA_DIR NEW_DATA_DIR OLD_WORK_DIR NEW_WORK_DIR");
}

const db = new DatabaseSync(catalogPath);
try {
  db.exec("BEGIN IMMEDIATE");
  const data = db.prepare("UPDATE sessions SET dbPath = replace(dbPath, ?, ?) WHERE dbPath LIKE ?")
    .run(oldDataDir, newDataDir, `${oldDataDir}%`);
  const work = db.prepare("UPDATE sessions SET cwd = replace(cwd, ?, ?) WHERE cwd LIKE ?")
    .run(oldWorkDir, newWorkDir, `${oldWorkDir}%`);
  db.exec("COMMIT");
  console.log(`Migrated ${data.changes} session database paths and ${work.changes} workspace paths.`);
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}
