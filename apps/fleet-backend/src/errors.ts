import type { ErrorRequestHandler } from "express";
import { ConversationBusy } from "@earendil-works/pi-durable";
import type { ErrorCode } from "../../fleet-sdk/src/api.js";

const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  not_found: 404,
  invalid: 400,
  busy: 409,
  conflict: 409,
  ambiguous: 409,
  unavailable: 503,
  archived: 409,
  internal: 500,
  offline: 503,
};

const isApiFaultLike = (value: unknown): value is Error & { code: ErrorCode; status: number } => {
  if (!(value instanceof Error)) return false;
  const candidate = value as Error & { code?: unknown; status?: unknown };
  return typeof candidate.code === "string" && candidate.code in STATUS && candidate.status === STATUS[candidate.code as ErrorCode];
};

export class ApiFault extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.status = STATUS[code];
  }
}

export const invalid = (message: string) => new ApiFault("invalid", message);
export const notFound = (message: string) => new ApiFault("not_found", message);

export const errorMiddleware: ErrorRequestHandler = (err, req, res, _next) => {
  let fault: ApiFault;
  if (err instanceof ApiFault) fault = err;
  else if (isApiFaultLike(err)) fault = new ApiFault(err.code, err.message);
  else if (err instanceof ConversationBusy) fault = new ApiFault("busy", "The agent is busy and the input asked to be rejected while busy");
  else if (err?.type === "entity.parse.failed") fault = invalid("Body must be valid JSON");
  else if (err?.type === "entity.too.large") fault = invalid("Body too large");
  else if (/App State changed while you were editing/.test(String(err?.message))) fault = new ApiFault("conflict", err.message);
  else if (err instanceof Error && /^(Field|Invalid|Use a JSON Pointer|Increment|The state root|State path|Parent must|Value must|Reserved field|App State must|State is too)/.test(err.message))
    fault = invalid(err.message);
  else {
    console.error(`[Fleet backend] ${req.method} ${req.path}:`, err instanceof Error ? err.stack : err);
    fault = new ApiFault("internal", err instanceof Error ? err.message : "Internal error");
  }
  if (res.headersSent) return void res.end();
  res.status(fault.status).json({ error: { code: fault.code, message: fault.message } });
};
