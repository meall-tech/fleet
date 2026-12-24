type ErrorCode = "invalid" | "not_found" | "conflict" | "unavailable";
const STATUS: Record<ErrorCode, number> = { invalid: 400, not_found: 404, conflict: 409, unavailable: 503 };
/** Structural HTTP faults are understood by Fleet without importing its private middleware. */
export class ApiFault extends Error {
  readonly status: number;
  constructor(readonly code: ErrorCode, message: string) { super(message); this.status = STATUS[code]; }
}
export const invalid = (message: string) => new ApiFault("invalid", message);
export const notFound = (message: string) => new ApiFault("not_found", message);
