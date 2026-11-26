import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Context } from "@earendil-works/chord/context";
import type { OperatorInputRequest, OperatorInputSpec } from "../../fleet-sdk/src/operator-input.js";
import { ApiFault, invalid, notFound } from "./errors.js";

type Row = { id: string; requestKey: string; sessionId: string; agentId: string; title: string; prompt: string; secret: number; choices: string | null; state: OperatorInputRequest["state"]; createdAt: number };
type Waiter = { promise: Promise<string>; resolve(value: string): void; reject(error: Error): void; spec: string; requestId: string };

export class OperatorInputs {
  private readonly db: DatabaseSync;
  private readonly waiters = new Map<string, Waiter>();
  private readonly requests = new Map<string, string>();

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS operator_inputs(
        id TEXT PRIMARY KEY, requestKey TEXT NOT NULL, sessionId TEXT NOT NULL, agentId TEXT NOT NULL,
        title TEXT NOT NULL, prompt TEXT NOT NULL, secret INTEGER NOT NULL, choices TEXT,
        state TEXT NOT NULL, createdAt INTEGER NOT NULL, UNIQUE(sessionId, agentId, requestKey));
      UPDATE operator_inputs SET state='interrupted' WHERE state='pending';`);
  }

  ask(spec: OperatorInputSpec, context: Context): Promise<string> {
    context.abortSignal?.throwIfAborted();
    if (!spec || typeof spec.requestKey !== "string" || !spec.requestKey.trim() || spec.requestKey.length > 128 ||
      typeof spec.sessionId !== "string" || !spec.sessionId || typeof spec.agentId !== "string" || !spec.agentId ||
      typeof spec.title !== "string" || !spec.title.trim() || spec.title.length > 200 ||
      typeof spec.prompt !== "string" || !spec.prompt.trim() || spec.prompt.length > 4000 || typeof spec.secret !== "boolean" ||
      (spec.choices !== undefined && (spec.secret || !Array.isArray(spec.choices) || spec.choices.length === 0 || spec.choices.length > 32 || spec.choices.some((v) => typeof v !== "string" || !v.trim() || v.length > 200))))
      throw invalid("Invalid operator input request");
    const safe = JSON.stringify(spec);
    const requestId = `${spec.sessionId}\0${spec.agentId}\0${spec.requestKey}`;
    const activeId = this.requests.get(requestId);
    if (activeId) {
      const active = this.waiters.get(activeId);
      if (!active) throw new ApiFault("conflict", "Operator input request is no longer active");
      if (active.spec !== safe) throw new ApiFault("conflict", "Operator input request key reused with different specification");
      return active.promise;
    }
    const prior = this.db.prepare("SELECT state FROM operator_inputs WHERE sessionId=? AND agentId=? AND requestKey=?")
      .get(spec.sessionId, spec.agentId, spec.requestKey) as { state: string } | undefined;
    if (prior) throw new ApiFault("conflict", `Operator input request is ${prior.state}; it cannot be replayed`);
    const id = randomUUID();
    this.db.prepare("INSERT INTO operator_inputs(id,requestKey,sessionId,agentId,title,prompt,secret,choices,state,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(id, spec.requestKey, spec.sessionId, spec.agentId, spec.title, spec.prompt, Number(spec.secret), spec.choices ? JSON.stringify(spec.choices) : null, "pending", Date.now());
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const onAbort = () => this.finish(id, "cancelled", undefined, new ApiFault("unavailable", "Operator input was cancelled"));
    context.abortSignal?.addEventListener("abort", onAbort, { once: true });
    this.waiters.set(id, {
      promise, spec: safe, requestId,
      resolve: (value) => { context.abortSignal?.removeEventListener("abort", onAbort); resolve(value); },
      reject: (error) => { context.abortSignal?.removeEventListener("abort", onAbort); reject(error); },
    });
    this.requests.set(requestId, id);
    return promise;
  }

  list(sessionId: string, pendingOnly = false): OperatorInputRequest[] {
    const rows = this.db.prepare(`SELECT * FROM operator_inputs WHERE sessionId=? ${pendingOnly ? "AND state='pending'" : ""} ORDER BY createdAt,id`).all(sessionId) as Row[];
    return rows.map((row) => ({ id: row.id, requestKey: row.requestKey, sessionId: row.sessionId, agentId: row.agentId,
      title: row.title, prompt: row.prompt, secret: Boolean(row.secret), ...(row.choices ? { choices: JSON.parse(row.choices) as string[] } : {}),
      state: row.state, createdAt: row.createdAt }));
  }

  reply(sessionId: string, id: string, value: unknown): void {
    if (typeof value !== "string" || value.length > 4000 || value.includes("\0")) throw invalid("value must be a string under 4001 characters without NUL");
    const row = this.ownedPending(sessionId, id);
    if (row.choices && !(JSON.parse(row.choices) as string[]).includes(value)) throw invalid("Select one of the offered choices");
    this.finish(id, "answered", value);
  }

  cancel(sessionId: string, id: string): void {
    this.ownedPending(sessionId, id);
    this.finish(id, "cancelled", undefined, new ApiFault("unavailable", "Operator input was cancelled"));
  }

  close(): void {
    for (const id of this.waiters.keys()) this.finish(id, "interrupted", undefined, new ApiFault("unavailable", "Operator input service closed"));
    this.db.close();
  }

  private ownedPending(sessionId: string, id: string) {
    const row = this.db.prepare("SELECT state,choices FROM operator_inputs WHERE id=? AND sessionId=?").get(id, sessionId) as { state: string; choices: string | null } | undefined;
    if (!row) throw notFound("Operator input not found");
    if (row.state !== "pending" || !this.waiters.has(id)) throw new ApiFault("conflict", "Operator input is no longer pending");
    return row;
  }

  private finish(id: string, state: string, value?: string, error?: Error) {
    const waiter = this.waiters.get(id);
    if (!waiter) return;
    this.waiters.delete(id);
    this.requests.delete(waiter.requestId);
    this.db.prepare("UPDATE operator_inputs SET state=? WHERE id=? AND state='pending'").run(state, id);
    if (error) waiter.reject(error); else waiter.resolve(value!);
  }
}
