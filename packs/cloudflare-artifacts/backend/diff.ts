/**
 * Git helpers for the workspace and diff durable jobs: clone/fetch Artifacts
 * remotes with header-based repo tokens and diff the fork against the baseline.
 */
import { execFile } from "node:child_process";
import { mkdir, rm, stat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export interface NameStatusEntry {
  status: string;
  path: string;
  oldPath?: string;
}

export const AUTH_HEADER = (token: string) => `http.extraHeader=Authorization: Bearer ${token}`;

/** Run git with a bounded timeout; the token never appears in error messages. */
export function git(args: string[], cwd?: string, timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const code = (error as NodeJS.ErrnoException & { code?: string }).code;
        reject(new Error(code === "ENOENT"
          ? "git is not installed on the Fleet core."
          : `git ${String(args[0] ?? "")} failed (exit ${code ?? "unknown"}); check the remote URL, tokens and network.`));
        return;
      }
      resolve(stdout);
    });
  });
}

export async function cloneRemote(remote: string, token: string, dir: string, timeoutMs = 300_000): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(path.dirname(dir), { recursive: true, mode: 0o700 });
  await git(["-c", AUTH_HEADER(token), "clone", "--no-checkout", remote, dir], undefined, timeoutMs);
  // Scrub any recorded remote URL beyond the anonymous remote value.
  await git(["remote", "set-url", "origin", remote], dir, timeoutMs);
}

/** Parse `git diff --name-status -z` output into entries; handles renames with two paths. */
export function parseNameStatus(raw: string): NameStatusEntry[] {
  const parts = raw.split("\0").filter((part) => part !== "");
  const entries: NameStatusEntry[] = [];
  for (let i = 0; i < parts.length;) {
    const status = parts[i++]!;
    const path = parts[i++]!;
    if (status.startsWith("R") || status.startsWith("C")) {
      const newPath = parts[i++]!;
      entries.push({ status, path: newPath, oldPath: path });
    } else {
      entries.push({ status, path });
    }
  }
  return entries;
}

const STATUS_LABELS: Record<string, string> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "typechange",
};

export function renderDiff(entries: NameStatusEntry[], meta: { baseline: string; fork: string; baselineRef?: string }): string {
  if (entries.length === 0) {
    return `# Cloudflare Artifacts diff\n\nbaseline: ${meta.baseline}\nfork: ${meta.fork}\n\nNo changed files: the fork matches the baseline.\n`;
  }
  const lines = [
    "# Cloudflare Artifacts diff",
    "",
    `baseline: ${meta.baseline}${meta.baselineRef ? ` @ ${meta.baselineRef}` : ""}`,
    `fork: ${meta.fork}`,
    "",
    ...entries.map((e) => `- ${STATUS_LABELS[e.status[0]!] ?? e.status}: ${e.oldPath ? `${e.oldPath} -> ${e.path}` : e.path}`),
    "",
    `${entries.length} changed file${entries.length === 1 ? "" : "s"}.`,
    "",
  ];
  return lines.join("\n");
}

/** Read a resolved ref (commit hash) from a local clone. */
export async function headOf(dir: string, ref = "HEAD"): Promise<string> {
  const stdout = await git(["rev-parse", ref], dir);
  return stdout.trim();
}

export async function writeArtifactText(dir: string, name: string, text: string): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, name);
  await writeFile(file, text, { mode: 0o600 });
  if (!(await stat(file)).isFile()) throw new Error("Diff artifact was not written");
  return file;
}

export async function readArtifactText(file: string): Promise<string> {
  return await readFile(file, "utf8");
}
