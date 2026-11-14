import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

type LockOwner = { pid: number; startTime: string | null; token: string; legacy?: boolean };
const ownedLocks = new Map<string, string>();

function processStartTime(pid: number): string | undefined {
  if (process.platform !== "linux") return undefined;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/);
    return /^\d+$/.test(fields[19] ?? "") ? fields[19] : undefined;
  } catch {
    return undefined;
  }
}

function parseOwner(contents: string): LockOwner | undefined {
  try {
    const value = JSON.parse(contents) as Partial<LockOwner>;
    if (
      Number.isSafeInteger(value.pid) && value.pid! > 0 &&
      typeof value.token === "string" &&
      (typeof value.startTime === "string" || value.startTime === null)
    ) return { pid: value.pid!, token: value.token, startTime: value.startTime };
  } catch {}
  const pid = Number(contents.trim());
  return Number.isSafeInteger(pid) && pid > 0
    ? { pid, token: "", startTime: null, legacy: true }
    : undefined;
}

function processOwnsLock(path: string, owner: LockOwner): boolean {
  if (ownedLocks.has(path)) return true;
  // A reused PID may be this process itself; it cannot own a lock until this
  // module has successfully created it during the current process lifetime.
  if (owner.pid === process.pid) return false;

  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
  }

  const startTime = processStartTime(owner.pid);
  if (owner.startTime && startTime) return owner.startTime === startTime;

  // Older releases wrote only a PID. On Linux, don't mistake a reused PID
  // belonging to Tuxee or another process for a still-running Fleet backend.
  if ((owner.legacy || !owner.startTime) && process.platform === "linux") {
    try {
      const command = readFileSync(`/proc/${owner.pid}/cmdline`, "utf8").replaceAll("\0", " ");
      if (command.trim()) return /(?:^|\s)src\/main\.ts(?:\s|$)/.test(command);
    } catch {}
  }
  return true;
}

export function lockFile(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  const contents = JSON.stringify({
    pid: process.pid,
    startTime: processStartTime(process.pid) ?? null,
    token: randomUUID(),
  });
  const take = () => {
    writeFileSync(path, contents, { flag: "wx", mode: 0o600 });
    ownedLocks.set(path, contents);
  };
  try {
    take();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const previous = readFileSync(path, "utf8");
    const owner = parseOwner(previous);
    if (!owner) throw Error(`Database lock is malformed: ${path}`);
    if (processOwnsLock(path, owner)) throw Error(`Database already owned by process ${owner.pid}: ${path}`);
    if (readFileSync(path, "utf8") !== previous) throw Error(`Database lock changed while recovering: ${path}`);
    unlinkSync(path);
    take();
  }
  return () => {
    let released = false;
    try {
      if (readFileSync(path, "utf8") === contents) {
        unlinkSync(path);
        released = true;
      }
    } catch {}
    if (released && ownedLocks.get(path) === contents) ownedLocks.delete(path);
  };
}
