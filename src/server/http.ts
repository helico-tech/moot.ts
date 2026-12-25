/** Every address of the server. contract.md, section 1. */
import type { Server } from "bun";
import { openapi } from "../api/openapi";
import { isOp } from "../api/ops";
import type { App } from "./app";
import { ASSETS, type Asset } from "./assets";
import { addressOf, Browser, type Cx, hash, keyOf, lookUp, touchToken } from "./auth";
import { newStream, type Stream } from "./events";
import { asFail, Fail, forbidden, invalid, notFound, signInFirst } from "./fail";
import { mcp } from "./mcp";
import NOT_BUILT from "./not-built.html" with { type: "text" };
import { post } from "./ops/message";
import { readableFile } from "./ops/file";
import { run } from "./run";
import { member } from "./store/channels";
import { incoming } from "./store/events";
import { fromSlack, MAX_MESSAGE } from "./text";

/** The most bytes of JSON in one request, and how far a longer body is read, only to be thrown away. */
export const MAX_BODY = 256 * 1024;
const MAX_WASTE = 40 * MAX_BODY, BODY_TIME = 30_000;

const NO_STORE = { "cache-control": "no-store" };
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; media-src 'self'; " +
  "manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const NOT_BUILT_POLICY = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";

function failed(error: unknown) {
  const fail = asFail(error);
  return Response.json(fail.body(), { status: fail.status, headers: { ...NO_STORE, ...(fail.retryAfter === null ? {} : { "retry-after": String(fail.retryAfter) }) } });
}
const nothing = () => notFound("There is nothing here.");
const brokeOff = () => invalid("The request broke off.");

/** Read before any refusal: a client that is still sending when the connection closes does not see the answer. */
async function bytesOf(req: Request): Promise<Uint8Array> {
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader(), parts: Uint8Array[] = [], late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(brokeOff()), BODY_TIME);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read().catch(() => { throw brokeOff(); }), late.promise]);
      if (done) break;
      size += value.length;
      if (size <= MAX_BODY) parts.push(value); else if (size > MAX_WASTE) break;
    }
  } finally {
    clearTimeout(timer);
    late.promise.catch(() => {});
    void reader.cancel().catch(() => {});
  }
  if (size > MAX_BODY) throw new Fail("too_large", "That is too much for one request.");
  if (size < Number(req.headers.get("content-length") ?? 0)) throw brokeOff();
  return Buffer.concat(parts);
}
function jsonOf(bytes: Uint8Array): unknown {
  if (!bytes.length) return {};
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { throw invalid("That is not JSON."); }
}
/** No form can send this type, so a form on another site cannot get past here. */
function mustBeJson(headers: Headers) {
  if (headers.get("content-type")?.split(";")[0]!.trim().toLowerCase() !== "application/json") throw invalid("Send JSON, with Content-Type: application/json.");
}

async function operation(app: App, req: Request, peer: string, op: string): Promise<Response> {
  let input: unknown, unread: Fail | undefined;
  try { const bytes = await bytesOf(req); mustBeJson(req.headers); input = jsonOf(bytes); } catch (error) { unread = asFail(error); }
  if (!isOp(op)) throw nothing();
  const cx: Cx = { caller: lookUp(app, keyOf(app, req.headers)), address: addressOf(app, req.headers, peer), browser: new Browser(app, req.headers) };
  const answer = await run(app, cx, op, input, unread).then((out) => Response.json(out, { headers: NO_STORE }), failed);
  if (cx.browser.cookie) answer.headers.append("set-cookie", cx.browser.cookie);
  return answer;
}

async function upload(app: App, req: Request, query: URLSearchParams): Promise<Response> {
  try {
    const caller = lookUp(app, keyOf(app, req.headers));
    if (!caller) throw signInFirst();
    touchToken(app, caller);
    app.limits.upload(caller.id);
    const side = (name: string) => { const n = Number(query.get(name)); return Number.isInteger(n) && n >= 1 && n <= 65_535 ? n : undefined; };
    const width = side("width"), height = side("height");
    return Response.json(await app.files.take(caller.id, req.body, {
      name: query.get("name"), type: req.headers.get("content-type"), length: Number(req.headers.get("content-length") ?? 0), ...(width && height ? { width, height } : {}),
    }), { headers: NO_STORE });
  } catch (error) {
    if (asFail(error).code === "internal") app.log(`An upload failed: ${error instanceof Error ? error.stack : String(error)}`);
    const answer = failed(error);
    // What is still coming is not read.
    answer.headers.set("connection", "close");
    return answer;
  }
}
function download(app: App, req: Request, id: string): Response {
  const caller = lookUp(app, keyOf(app, req.headers, { checkOrigin: false }));
  if (!caller) throw signInFirst();
  touchToken(app, caller);
  if (!/^\d{1,15}$/.test(id)) throw notFound("This file doesn’t exist.");
  return app.files.answer(app.store.read((tx) => readableFile(tx, Number(id), caller.id)), req.headers);
}
async function hook(app: App, req: Request, token: string): Promise<Response> {
  const bytes = await bytesOf(req), found = app.store.read((tx) => incoming(tx, hash(token)));
  if (!found || found.deactivated_at !== null) throw notFound("This webhook doesn’t exist.");
  app.limits.hook(found.id);
  const said = jsonOf(bytes), text = said && typeof said === "object" ? (said as { text?: unknown }).text : undefined;
  if (typeof text !== "string") throw invalid('Send JSON with a text: {"text": "Build 212 passed"}').at("text");
  // Said here: a private channel does not even exist for a bot that was taken out of it.
  if (!app.store.read((tx) => member(tx, found.channel_id, found.user_id))) throw forbidden("This webhook’s bot is no longer in the channel.");
  const all = fromSlack(text), letters = [...all];
  post(app, { channel: found.channel_id, user: found.user_id, text: letters.length > MAX_MESSAGE ? `${letters.slice(0, MAX_MESSAGE - 1).join("")}…` : all });
  return new Response("ok", { headers: { ...NO_STORE, "content-type": "text/plain; charset=utf-8" } });
}

/** The file at this path, or the app itself, which has its own page for an unknown address. */
export function asset(files: Map<string, Asset>, method: string, path: string): Response {
  if (method !== "GET" && method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  const hashed = path.startsWith("/assets/"), file = files.get(path);
  // A file of an older or a newer moot. With the page in its place a browser would run HTML as a script.
  if (!file && hashed) return new Response(null, { status: 404, headers: { "cache-control": "no-cache" } });
  const shown = file ?? files.get("/index.html");
  if (!shown) return new Response(NOT_BUILT as unknown as string, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": NOT_BUILT_POLICY, "cache-control": "no-cache" } });
  return new Response(shown.body, {
    headers: {
      "content-type": shown.type, "content-security-policy": POLICY, "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
      ...(shown.gzip ? { "content-encoding": "gzip" } : {}),
    },
  });
}

type Listening = Server<Stream>;
export function http(app: App, assets = ASSETS) {
  const files = new Map(assets.map((one) => [one.path, one]));
  let document: string | undefined;

  async function answer(req: Request, server: Listening): Promise<Response | undefined> {
    const [, path = "/", query = ""] = /^[a-z]+:\/\/[^/?#]*([^?#]*)\??([^#]*)/i.exec(req.url) ?? [], { method } = req;
    const peer = server.requestIP(req)?.address ?? "";
    if (path === "/healthz" && (method === "GET" || method === "HEAD")) return new Response("ok", { headers: { ...NO_STORE, "content-type": "text/plain; charset=utf-8" } });
    if (path === "/mcp") return mcp(app, req, peer, async () => { const bytes = await bytesOf(req); mustBeJson(req.headers); return jsonOf(bytes); });
    if (path === "/api" || path.startsWith("/api/")) {
      if (method === "GET" && path === "/api/v1/events") {
        if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") throw invalid("Open this address as a WebSocket.");
        const data = newStream(keyOf(app, req.headers), new URLSearchParams(query).get("since"));
        if (server.upgrade(req, { data })) return undefined;
        throw invalid("Open this address as a WebSocket.");
      }
      if (method === "GET" && path === "/api/v1/openapi.json") return new Response((document ??= JSON.stringify(openapi())), { headers: { ...NO_STORE, "content-type": "application/json" } });
      if (method === "POST" && path === "/api/v1/files") {
        server.timeout(req, 0); // Bun's clock cuts a slow line without an answer; `take` has its own
        return upload(app, req, new URLSearchParams(query));
      }
      if (method === "POST") return operation(app, req, peer, path.startsWith("/api/v1/") ? path.slice("/api/v1/".length) : "");
      throw nothing();
    }
    if (path.startsWith("/files/")) {
      const [, id] = /^\/files\/([^/]+)\/[^/]*$/.exec(path) ?? [];
      if (id === undefined || (method !== "GET" && method !== "HEAD")) throw nothing();
      return download(app, req, id);
    }
    if (path.startsWith("/hooks/")) {
      if (method !== "POST") throw nothing();
      return hook(app, req, path.slice("/hooks/".length));
    }
    return asset(files, method, path);
  }

  return {
    // Seconds without a byte. An upload over a bad line may take long, but it does not stand still.
    idleTimeout: 30,
    // Each address has a limit of its own, with an answer that says so.
    maxRequestBodySize: Number.MAX_SAFE_INTEGER,
    // With `development: false` Bun shares the port, and a second moot would take half of the requests of the first.
    reusePort: false,
    websocket: app.hub.websocket,
    async fetch(req: Request, server: Listening): Promise<Response | undefined> {
      let res: Response | undefined;
      try { res = await answer(req, server); } catch (error) {
        if (asFail(error).code === "internal") app.log(`${req.method} failed: ${error instanceof Error ? error.stack : String(error)}`);
        res = failed(error);
      }
      res?.headers.set("x-content-type-options", "nosniff");
      res?.headers.set("referrer-policy", "same-origin");
      return res;
    },
  };
}
