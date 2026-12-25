/** Who is asking: a browser by its session cookie, a program by its bearer token. */
import { CryptoHasher, password as argon } from "bun";
import type { App } from "./app";
import { asFail, forbidden, signInFirst } from "./fail";
import { type Caller, sessionCaller, tokenCaller, useKey } from "./store/people";

const HOUR = 3_600_000;
const COOKIE = "moot_session";
/** A page on plain HTTP can set `moot_session`, but no name that starts like this. */
const SECURE_COOKIE = "__Host-moot_session";

/** 32 random bytes in 43 characters: what a cookie, a token or a link holds. */
export const secret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
/** All that the database keeps of a secret. */
export const hash = (secret: string) => new CryptoHasher("sha256").update(secret).digest() as Uint8Array;

/** What signing in and links need to know of the browser that asks, and the cookie that it gets with the answer. */
export class Browser {
  readonly #https: boolean;
  /** Where people open moot, for a link that somebody sends: `MOOT_URL`, or else where this browser opened it. */
  readonly address: string | undefined;
  readonly userAgent: string;
  readonly #session: string | undefined;
  /** The `Set-Cookie` of the answer. */
  cookie: string | undefined;
  constructor(app: App, headers: Headers) {
    const host = headers.get("host");
    this.#https = isHttps(app, headers);
    this.address = app.url ?? (host ? `${this.#https ? "https" : "http"}://${host}` : undefined);
    this.userAgent = [...(headers.get("user-agent") ?? "")].slice(0, 300).join("").toWellFormed();
    this.#session = cookieOf(app, headers);
  }
  /** The browser keeps it for 90 days from now. */
  keep(session: string) { this.#send(session, 7_776_000); }
  forget() { this.#send("", 0); }
  again() { if (this.#session && this.cookie === undefined) this.keep(this.#session); }
  #send(value: string, seconds: number) {
    this.cookie = `${this.#https ? SECURE_COOKIE : COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${this.#https ? "; Secure" : ""}`;
  }
}

/** What a handler knows of the request. */
export type Cx = { caller: Caller | undefined; address: string; browser: Browser };
export const callerOf = (cx: Cx) => { if (!cx.caller) throw signInFirst(); return cx.caller; };
/** For what a program cannot do for itself. */
export const personOf = (cx: Cx) => {
  const caller = callerOf(cx);
  if (caller.kind === "bot") throw forbidden("A bot cannot do this.");
  return caller;
};
export const sessionOf = (cx: Cx) => {
  const { key } = callerOf(cx);
  if (key.kind !== "session") throw forbidden("Sign in with a browser to do this.");
  return key.id;
};
export const isAdmin = ({ role }: Caller) => role !== "member";

function bearer(headers: Headers) {
  const [scheme, ...rest] = (headers.get("authorization") ?? "").split(" ");
  return scheme!.toLowerCase() === "bearer" ? rest.join(" ").trim() : undefined;
}
function isHttps(app: App, headers: Headers) {
  const ours = app.url?.startsWith("https://") ? app.url.slice(8) : undefined;
  return headers.get("x-forwarded-proto") === "https" || (ours !== undefined && headers.get("host")?.toLowerCase() === ours.toLowerCase());
}
function cookieOf(app: App, headers: Headers) {
  const name = `${isHttps(app, headers) ? SECURE_COOKIE : COOKIE}=`;
  return headers.get("cookie")?.split(";").map((c) => c.trim()).find((c) => c.startsWith(name))?.slice(name.length);
}
/** A browser says where a request comes from. Host and port only: TLS may end at a proxy in front. */
function sameOrigin(headers: Headers) {
  const origin = headers.get("origin"), site = headers.get("sec-fetch-site");
  if (origin === null && site === null) return false;
  return (origin === null || origin.split("://")[1]?.toLowerCase() === headers.get("host")?.toLowerCase()) && (site === null || site === "same-origin");
}

/** What somebody signs in with, to look it up again. Only its hash. */
export type Key = { kind: "session" | "token"; hash: Uint8Array };
/** One that comes with a cookie must come from moot's own pages. One with a bearer token may come from anywhere: its cookie is ignored. */
export function keyOf(app: App, headers: Headers, { checkOrigin = true } = {}): Key | undefined {
  const token = bearer(headers);
  if (token !== undefined) return { kind: "token", hash: hash(token) };
  const cookie = cookieOf(app, headers);
  if (cookie === undefined) return;
  if (checkOrigin && !sameOrigin(headers)) throw forbidden("This request came from another site.");
  return { kind: "session", hash: hash(cookie) };
}
export const lookUp = (app: App, key: Key | undefined) =>
  key && app.store.read((tx) => (key.kind === "session" ? sessionCaller : tokenCaller)(tx, key.hash));
export const tokenOnly = (app: App, headers: Headers) => (bearer(headers) === undefined ? undefined : lookUp(app, keyOf(app, headers)));

/** Notes that a session or token is used, at most once an hour: whether it did now. When this fails, the call goes on. */
function noteUse(app: App, { key, used_at }: Caller) {
  const now = app.clock.now();
  if (used_at !== null && now - used_at < HOUR) return false;
  try { return app.store.write((tx) => useKey(tx, key, now - HOUR)); } catch (error) {
    app.log(`Cannot note that a session or token was used: ${asFail(error).code}`);
    return false;
  }
}
/** For an operation. The browser then gets its cookie again. */
export function touch(app: App, { caller, browser }: Cx) {
  if (caller && noteUse(app, caller) && caller.key.kind === "session") browser.again();
}
/** For a file or a stream, where no cookie goes with the answer. A session is left alone: noted here, its next operation would not send the cookie. */
export function touchToken(app: App, caller: Caller) {
  if (caller.key.kind === "token") noteUse(app, caller);
}

/** argon2id, 19 MiB, 2 passes, 1 lane; at most 4 at a time. Never with a transaction open. */
const HOW = { algorithm: "argon2id", memoryCost: 19_456, timeCost: 2 } as const;
/** No password fits it: salt and hash are all zeros. */
const NOBODY = `$argon2id$v=19$m=19456,t=2,p=1$${"A".repeat(22)}$${"A".repeat(43)}`;
let busy = 0;
const waiting: (() => void)[] = [];
async function slowly<T>(work: () => Promise<T>) {
  if (busy >= 4) await new Promise<void>((go) => waiting.push(go)); else busy++;
  try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else busy--; }
}
export const hashPassword = (password: string) => slowly(() => argon.hash(password, HOW));
/** Without a hash the answer is no, and takes as long. */
export const checkPassword = (password: string, against: string | undefined) =>
  slowly(async () => { try { return await argon.verify(password || "\0", against ?? NOBODY) && password !== "" && against !== undefined; } catch { return false; } });

// ---- where a request comes from

const v4 = (ip: string) => ip.replace(/^::ffff:(?=\d+\.)/i, "");
const isLoopback = (ip: string) => ip.startsWith("127.") || ip === "::1";
const isPrivate = (ip: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) || /^f[cd]/i.test(ip);
/** A whole /64 counts as one, because that is what one person gets. */
function part(ip: string) {
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.toLowerCase().split("::"), left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
  return [...left, ...Array(tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length)).fill("0"), ...right].slice(0, 4).map((h) => h.replace(/^0+(?=.)/, "")).join(":");
}
const isIp = (text: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(text) || /^[0-9a-f:.]*:[0-9a-f:.]*$/i.test(text);
/** The address of the connection, or what the proxy in front says it was: anybody else could write there what they like. */
export function addressOf(app: App, headers: Headers, peer: string) {
  const from = v4(peer), proxy = isLoopback(from) || (isPrivate(from) && !!app.url?.startsWith("https://"));
  const said = proxy ? headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
  return part(said && isIp(said) ? v4(said) : from);
}
