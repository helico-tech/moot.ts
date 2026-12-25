import { type ErrorCode, ERRORS } from "../api/types";

/** An error of the contract: whoever asked gets it as it is. */
export class Fail extends Error {
  readonly code: ErrorCode;
  field: string | null = null;
  retryAfter: number | null = null;
  constructor(code: ErrorCode, message: string) { super(message); this.code = code; }
  /** Names the input at fault. */
  at(field: string) { this.field = field; return this; }
  get status() { return ERRORS[this.code].status; }
  body() { return { error: { code: this.code, message: this.message, field: this.field, retry_after: this.retryAfter } }; }
}
export const invalid = (message: string) => new Fail("invalid", message);
export const forbidden = (message: string) => new Fail("forbidden", message);
export const notFound = (message: string) => new Fail("not_found", message);
export const conflict = (message: string) => new Fail("conflict", message);
export const signInFirst = () => new Fail("unauthorized", "Sign in to go on.");
export const DISK_FULL = "The server’s disk is full. Ask the person who runs it to make room.";

/** What went wrong, as whoever asked may know it. The rest is for the log. */
export function asFail(error: unknown): Fail {
  if (error instanceof Fail) return error;
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "SQLITE_FULL" || code === "ENOSPC" || code === "EDQUOT") return new Fail("unavailable", DISK_FULL);
  if (typeof code === "string" && code.startsWith("SQLITE_BUSY")) return new Fail("unavailable", "That didn’t work. Try again.");
  return new Fail("internal", "That didn’t work. Try again.");
}
