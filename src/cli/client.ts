/** Asks a server. What goes wrong becomes a `Failure` with the exit code of the contract. */
import type { Input, Op, Output } from "../api/ops";
import { ERRORS, type ErrorCode } from "../api/types";
import { compact, line, say } from "./output";

export class Failure extends Error {
  readonly code: ErrorCode;
  readonly field: string | null;
  /** `null`: it is not from the server. */
  readonly status: number | null;
  constructor(code: ErrorCode, message: string, field: string | null = null, status: number | null = null) {
    super(message);
    this.code = code; this.field = field; this.status = status;
  }
  get exit(): number { return ERRORS[this.code].exit; }
  get retryable() { return this.exit === 6; }
  print(asJson: boolean) {
    const { code, message, field, status, retryable } = this;
    say(asJson ? compact({ error: { code, message, field, status, retryable } }) : line(message));
    return this.exit;
  }
}

const CAUSES: Record<string, string> = {
  ConnectionRefused: "connection refused", ECONNREFUSED: "connection refused", FailedToOpenSocket: "no connection", ConnectionClosed: "it closed the connection",
  ECONNRESET: "it closed the connection", TimeoutError: "no answer in 30 seconds",
};
export function away(server: string, e: unknown) {
  const { code, name, message } = e as { code?: string; name?: string; message?: string };
  const cause = CAUSES[String(code)] ?? CAUSES[String(name)] ?? String(message ?? e).replace(/\.$/, "");
  return new Failure("unavailable", `Can’t reach moot at ${server}: ${cause}. Is it running? --server names another one.`);
}

/** `https://chat.example.com`, without a path: moot is a site of its own. */
export function siteUrl(typed: string): string | undefined {
  if (!/^https?:\/\/[^/?#@\s]+\/?$/i.test(typed) || !URL.canParse(typed)) return undefined;
  return new URL(typed).origin;
}

export interface Who { server: string; headers: Record<string, string> }
export async function ask<O extends Op>({ server, headers }: Who, op: O, input: Input<O>): Promise<{ answer: Output<O>; cookies: string[] }> {
  let res: Response, body: string;
  try {
    res = await fetch(`${server}/api/v1/${op}`, {
      method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(input),
      redirect: "manual", // moot never sends one, and it could lead to another server
      signal: AbortSignal.timeout(30_000),
    });
    body = await res.text();
  } catch (e) { throw away(server, e); }
  let json: unknown;
  try { json = JSON.parse(body); } catch { /* such as the page of a proxy in front of a moot that is down */ }
  if (res.status === 200 && typeof json === "object" && json !== null) return { answer: json as Output<O>, cookies: res.headers.getSetCookie() };
  const error = (json as { error?: { code?: unknown; message?: unknown; field?: unknown } } | undefined)?.error;
  if (typeof error?.code === "string" && Object.hasOwn(ERRORS, error.code) && typeof error.message === "string") {
    throw new Failure(error.code as ErrorCode, error.message, typeof error.field === "string" ? error.field : null, res.status);
  }
  throw new Failure(res.status >= 500 ? "unavailable" : "internal", `What answers at ${server} is not moot (status ${`${res.status} ${res.statusText}`.trim()}). --server names another one.`);
}
