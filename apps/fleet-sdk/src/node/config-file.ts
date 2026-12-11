import { copyFileSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { parse, stringify, YAMLParseError } from "yaml";
import { parseNetworkConfig } from "./config.js";

type Document = Record<string, unknown> & { devices?: Record<string, unknown> };

export function readNetworkDocument(file: string): Document {
  const path = resolve(file);
  if (!existsSync(path)) return { defaults: { port: 4780 }, devices: {} };
  const value = parse(readFileSync(path, "utf8")) ?? {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw Error(`${path}: network document must be a map`);
  const document = value as Document;
  if (document.devices !== undefined && (typeof document.devices !== "object" || document.devices === null || Array.isArray(document.devices)))
    throw Error(`${path}: devices must be a map`);
  if (document.defaults !== undefined && (typeof document.defaults !== "object" || document.defaults === null || Array.isArray(document.defaults)))
    throw Error(`${path}: defaults must be a map`);
  document.devices ??= {};
  return document;
}

/** Message of a YAML parse failure while reading the network document, else undefined.
 *  Surfaced to operators so a manually broken file (e.g. a duplicate `host:` key) is
 *  diagnosable: the message names the problem and line, never a filesystem path. */
export function networkConfigParseMessage(error: unknown): string | undefined {
  return error instanceof YAMLParseError ? error.message : undefined;
}

export function writeNetworkDocument(file: string, document: Document, backup = true): string | undefined {
  const path = resolve(file);
  const text = stringify(document, { lineWidth: 110 });
  parseNetworkConfig(text, path);
  mkdirSync(dirname(path), { recursive: true });
  let backupPath: string | undefined;
  if (backup && existsSync(path)) {
    backupPath = `${path}.backup-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`;
    copyFileSync(path, backupPath);
  }
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, { mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch {}
    throw error;
  }
  return backupPath;
}

/** Serialize cooperating CLI and hub mutations, including their registry writes. */
export async function withNetworkMutation<T>(file: string, action: () => T | Promise<T>): Promise<T> {
  const path = resolve(file);
  mkdirSync(dirname(path), { recursive: true });
  const lock = `${path}.mutation-lock`;
  let fd: number;
  try { fd = openSync(lock, "wx", 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw Object.assign(Error("Another Fleet network change is in progress."), { code: "NETWORK_BUSY" });
  }
  try { return await action(); }
  finally { closeSync(fd); unlinkSync(lock); }
}

/** Remove only the network definition and registry entry; never call a driver. */
export function detachNetworkDevice(file: string, registry: import("./registry.js").NetworkRegistry, id: string): boolean {
  const document = readNetworkDocument(file);
  const defined = Object.hasOwn(document.devices!, id);
  if (defined) {
    delete document.devices![id];
    writeNetworkDocument(file, document);
  }
  return registry.remove(id) || defined;
}
