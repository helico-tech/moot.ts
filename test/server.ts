/** A whole server inside the test's own process, and people who call it over HTTP. */
import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Input, Op, Output } from "../src/api/ops";
import type { ErrorCode, Event, EventType, Role } from "../src/api/types";
import { App, type Options } from "../src/server/app";
import { hash, secret } from "../src/server/auth";
import { Clock } from "../src/server/clock";
import { http } from "../src/server/http";
import { enter } from "../src/server/ops/channel";
import { Store } from "../src/server/store";
import { addChannel } from "../src/server/store/channels";
import { addSession, addToken, addUser, generalId, nameWorkspace, user } from "../src/server/store/people";

/** Thursday 2026-03-12, 14:30 UTC. */
export const NOW = 1_773_325_800_000;
export const PASSWORD = "ten or more";
/** The cheapest hash that is a hash: signing in is not what most tests are about. */
const HASH = await Bun.password.hash(PASSWORD, { algorithm: "argon2id", memoryCost: 8, timeCost: 1 });

export type Failed = { status: number; code: ErrorCode; message: string; field: string | null; retry_after: number | null };
export type Frame = Event | { type: EventType; at: number; data: unknown; seq?: number };

/** Hears the stream of one person. */
export class Listener {
  readonly frames: any[] = [];
  readonly closed = Promise.withResolvers<{ code: number; reason: string }>();
  readonly socket: WebSocket;
  #news = Promise.withResolvers<void>();
  constructor(url: string, headers: Record<string, string>) {
    this.socket = new WebSocket(url, { headers } as unknown as string[]);
    this.socket.onmessage = ({ data }) => { this.frames.push(JSON.parse(String(data))); this.#news.resolve(); this.#news = Promise.withResolvers(); };
    this.socket.onclose = ({ code, reason }) => { this.closed.resolve({ code, reason }); this.#news.resolve(); };
  }
  /** Waits for a frame that fits, also one that came before. */
  async until(fits: (frame: any) => boolean, ms = 3000): Promise<any> {
    const end = performance.now() + ms;
    for (;;) {
      const found = this.frames.find(fits);
      if (found) return found;
      const left = end - performance.now();
      if (left <= 0) throw new Error(`it did not come; heard: ${this.frames.map((f) => f.type).join(" ")}`);
      await Promise.race([this.#news.promise, Bun.sleep(left)]);
    }
  }
  ready() { return this.until((frame) => frame.type === "ping"); }
  close() { this.socket.close(); }
}

/** A connection by hand, for what no client library sends: half a request, or a stream that nobody reads. */
export class Wire {
  readonly socket: net.Socket;
  got: Buffer = Buffer.alloc(0);
  readonly closed = Promise.withResolvers<void>();
  #news = Promise.withResolvers<void>();
  constructor(url: string, sent: string) {
    const { hostname, port } = new URL(url);
    this.socket = net.connect(Number(port), hostname);
    this.socket.on("data", (data: Buffer) => { this.got = Buffer.concat([this.got, data]); this.#tell(); });
    this.socket.on("error", () => {});
    this.socket.on("close", () => { this.closed.resolve(); this.#tell(); });
    this.socket.write(sent);
  }
  #tell() { this.#news.resolve(); this.#news = Promise.withResolvers(); }
  /** Opens the stream of a client that has a token. */
  static stream(of: Client, query = "") {
    return new Wire(of.server.url, `GET /api/v1/events${query} HTTP/1.1\r\nhost: x\r\nauthorization: ${of.headers.authorization}\r\nconnection: upgrade\r\nupgrade: websocket\r\nsec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
  }
  get text() { return this.got.toString(); }
  async until(fits: () => boolean, ms = 3000) {
    for (const end = performance.now() + ms; !fits();) {
      const left = end - performance.now();
      if (left <= 0) throw new Error(`it did not come; got: ${this.text.slice(0, 300)}`);
      await Promise.race([this.#news.promise, Bun.sleep(left)]);
    }
  }
  /** What the server sent on a stream: its frames, and the code of its close. */
  frames() {
    const all: { op: number; body: Buffer }[] = [];
    let at = this.got.indexOf("\r\n\r\n") + 4;
    while (at >= 4 && at + 2 <= this.got.length) {
      const short = this.got[at + 1]! & 127, head = short < 126 ? 2 : short === 126 ? 4 : 10;
      if (at + head > this.got.length) break;
      const size = short < 126 ? short : short === 126 ? this.got.readUInt16BE(at + 2) : Number(this.got.readBigUInt64BE(at + 2));
      if (at + head + size > this.got.length) break;
      all.push({ op: this.got[at]! & 15, body: this.got.subarray(at + head, at + head + size) });
      at += head + size;
    }
    const end = all.find(({ op }) => op === 8);
    return { events: all.filter(({ op }) => op === 1).map(({ body }) => JSON.parse(body.toString()) as { type: string; seq?: number; data: any }), close: end && { code: end.body.readUInt16BE(0), reason: end.body.subarray(2).toString() } };
  }
}

export class Client {
  readonly server: TestServer;
  readonly id: number;
  readonly handle: string;
  headers: Record<string, string>;
  constructor(server: TestServer, id: number, handle: string, headers: Record<string, string>) { this.server = server; this.id = id; this.handle = handle; this.headers = headers; }

  /** `path` starts with `/`. */
  fetch(path: string, init: RequestInit = {}) { return fetch(this.server.url + path, { redirect: "manual", ...init, headers: { ...this.headers, ...(init.headers as Record<string, string> | undefined) } }); }
  raw(op: string, input: unknown = {}, headers: Record<string, string> = {}) {
    return this.fetch(`/api/v1/${op}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(input) });
  }
  /** It must work. */
  async call<O extends Op>(op: O, ...[input]: Record<string, never> extends Input<O> ? [Input<O>?] : [Input<O>]): Promise<Output<O>> {
    const answer = await this.raw(op, input), body = await answer.json();
    if (answer.status !== 200) throw new Error(`${op} as ${this.handle}: ${answer.status} ${JSON.stringify(body)}`);
    return body as Output<O>;
  }
  /** It must not. Any input, because a wrong one is what a test may be about. */
  async fails(op: Op, input: unknown = {}): Promise<Failed> {
    const answer = await this.raw(op, input), body = (await answer.json()) as { error?: Omit<Failed, "status"> };
    if (answer.status === 200 || !body.error) throw new Error(`${op} as ${this.handle} worked: ${JSON.stringify(body)}`);
    return { status: answer.status, ...body.error };
  }
  upload(name: string, bytes: BodyInit, { type, query = "" }: { type?: string; query?: string } = {}) {
    return this.fetch(`/api/v1/files?name=${encodeURIComponent(name)}${query}`, { method: "POST", body: bytes, headers: type ? { "content-type": type } : {} });
  }
  /** Calls what gives a session: the answer, its whole `Set-Cookie`, and the browser that keeps it. */
  async signIn(op: Op, input: unknown, headers: Record<string, string> = {}) {
    const answer = await this.raw(op, input, headers), out = (await answer.json()) as any, cookie = answer.headers.get("set-cookie") ?? "";
    if (answer.status !== 200) throw new Error(`${op}: ${answer.status} ${JSON.stringify(out)}`);
    return { out, cookie, browser: new Client(this.server, out.user.id, out.user.handle, { ...this.headers, ...headers, cookie: cookie.split(";")[0]! }) };
  }
  /** Without `since`: from now on. Await `ready()` before you do what it should hear. */
  listen(since?: number) { return new Listener(`${this.server.url.replace("http", "ws")}/api/v1/events${since === undefined ? "" : `?since=${since}`}`, this.headers); }
  /** Runs `act`, and says which stored events this person got of it, in order. */
  async hears(act: () => Promise<unknown>): Promise<any[]> {
    const before = this.server.app.store.read((tx) => tx.one<{ seq: number }>("SELECT ifnull(max(seq), 0) AS seq FROM events")!.seq);
    await act();
    const { items } = await this.call("event.list", { since: before } as Input<"event.list">);
    return items;
  }
}

type Start = Partial<Omit<Options, "store" | "clock" | "files">> & { /** On disk, so that `restart` finds it again. */ disk?: boolean; now?: number | null };
export class TestServer {
  readonly dir = mkdtempSync(path.join(tmpdir(), "moot-test-"));
  readonly logged: string[] = [];
  readonly clock: Clock;
  app!: App;
  url = "";
  #server!: Bun.Server<any>;
  readonly #start: Start;
  private constructor(start: Start) { this.#start = start; this.clock = new Clock(start.now === null ? undefined : (start.now ?? NOW)); }

  /** With a workspace, `#general` and Ada, who owns it. Give `null` for one that nobody has set up. */
  static async start(start: Start = {}) { const server = new TestServer(start); server.#open(); return server; }
  #open() {
    const { disk, now: _, ...options } = this.#start;
    const store = disk ? Store.open(path.join(this.dir, "moot.db"), this.clock) : Store.inMemory(this.clock);
    this.app = new App({ store, clock: this.clock, files: path.join(this.dir, "files"), limits: false, log: (line) => { this.logged.push(line); }, ...options });
    this.#server = Bun.serve({ hostname: "127.0.0.1", port: Number(this.url.split(":")[2] ?? 0), ...http(this.app), development: false });
    this.url = `http://127.0.0.1:${this.#server.port}`;
    this.app.webhooks.start();
  }
  /** The same data at the same address, a new process as far as anyone can tell. Needs `disk`. */
  async restart() { await this.#close(); this.#open(); }
  async #close() { this.app.stop(); await this.#server.stop(true); this.app.store.close(); }
  async stop() { await this.#close(); rmSync(this.dir, { recursive: true, force: true }); }
  async [Symbol.asyncDispose]() { await this.stop(); }

  /** What the database has. */
  sql<T = Record<string, any>>(query: string, ...args: (string | number | null)[]): T[] { return this.app.store.read((tx) => tx.all<T>(query, ...args)); }
  /** Runs `act`, and says what each of these people got of it: the stored events, without `seq` and `at`. */
  async told(act: () => Promise<unknown>, ...people: Client[]): Promise<{ type: EventType; data: any }[][]> {
    const [{ seq } = { seq: 0 }] = this.sql<{ seq: number }>("SELECT ifnull(max(seq), 0) AS seq FROM events");
    await act();
    return Promise.all(people.map(async (one) => (await one.call("event.list", { since: seq })).items.map(({ type, data }) => ({ type, data }))));
  }
  nobody() { return new Client(this, 0, "nobody", { origin: this.url }); }
  /** The first one makes the workspace, and is its owner. Everyone is in `#general`. */
  person(handle: string, role?: Role, name = handle[0]!.toUpperCase() + handle.slice(1)): Client {
    const token = secret();
    const id = this.app.store.write((tx) => {
      const first = generalId(tx) === null, id = addUser(tx, { kind: "human", handle, name, role: role ?? (first ? "owner" : "member"), password: HASH });
      if (first) nameWorkspace(tx, "Harbour Bikes", addChannel(tx, "public", "general", "", id));
      tx.emit("user.created", { user: user(tx, id) });
      enter(tx, generalId(tx)!, id, id);
      addSession(tx, id, hash(token), "a test");
      return id;
    });
    return new Client(this, id, handle, { cookie: `moot_session=${token}`, origin: this.url });
  }
  /** The same person in another browser. */
  session(of: Client): Client {
    const token = secret();
    this.app.store.write((tx) => addSession(tx, of.id, hash(token), "a test"));
    return new Client(this, of.id, of.handle, { cookie: `moot_session=${token}`, origin: this.url });
  }
  /** Somebody who comes with a token. For a bot, `by` is the admin who made it. */
  token(of: Client | number, by: Client): Client {
    const secretOf = `moot_${secret()}`, id = typeof of === "number" ? of : of.id;
    this.app.store.write((tx) => addToken(tx, id, "a test", hash(secretOf), by.id));
    return new Client(this, id, this.app.store.read((tx) => user(tx, id)).handle, { authorization: `Bearer ${secretOf}` });
  }
  bot(handle: string, by: Client): Client { return this.token(this.app.store.write((tx) => addUser(tx, { kind: "bot", handle, name: handle })), by); }
}

// ---- what many tests ask

/** What each of them got of what `act` did, as the type and the data of each stored event. */
export async function heard(server: TestServer, people: Client[], act: () => Promise<unknown>): Promise<{ type: EventType; data: any }[][]> {
  const since = server.app.store.read((tx) => tx.one<{ seq: number }>("SELECT max(seq) AS seq FROM events")!.seq);
  await act();
  return Promise.all(people.map(async (one) => (await one.call("event.list", { since, limit: 500 })).items.map(({ type, data }) => ({ type, data }))));
}
export const types = (events: { type: string }[]) => events.map(({ type }) => type);
/** A private channel is not there for those who are not in it, the owner too: the same answer as for one that never was. The input gets the channel. */
export async function hiddenFromOutsiders(op: Op, input: object = {}) {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), cleo = server.person("cleo", "admin"), secret = await ben.call("channel.create", { name: "secret", kind: "private" });
  const outsiders = [ada, cleo, server.person("dan"), server.bot("bot", ada)];
  const got = await ben.hears(async () => {
    for (const client of outsiders) {
      const none = await client.fails(op, { ...input, channel: 999 });
      if (client.id !== ada.id && none.code === "forbidden") continue; // not for them at all
      expect(none).toMatchObject({ status: 404, code: "not_found", message: "This conversation doesn’t exist, or you’re not in it.", field: null });
      for (const channel of [secret.id, String(secret.id), "secret", "#Secret"]) expect(await client.fails(op, { ...input, channel })).toEqual(none);
    }
  });
  expect(got).toEqual([]);
}
/** What leads nowhere, and what is no channel at all. The input gets the channel. */
export async function noSuchChannel(op: Op, input: object = {}) {
  await using server = await TestServer.start();
  const ada = server.person("ada");
  for (const channel of [0, -1, 999, "999", "", "#", "##general", "gener", "%", "' OR 1=1 --"]) {
    expect(await ada.fails(op, { ...input, channel })).toMatchObject({ status: 404, code: "not_found", message: "This conversation doesn’t exist, or you’re not in it.", field: null });
  }
  for (const channel of [[1], { id: 1 }, 1.5, true]) expect(await ada.fails(op, { ...input, channel })).toMatchObject({ status: 400, code: "invalid", field: null });
  expect((await ada.fails(op, { ...input, channel: "general", colour: 1 })).code).toBe("invalid");
}
