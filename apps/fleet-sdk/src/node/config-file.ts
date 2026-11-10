import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { parse, stringify } from "yaml";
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
