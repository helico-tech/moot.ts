/** `GET /api/v1/events`: a WebSocket that sends one person the events they may see. contract.md, section 5. */
import type { ServerWebSocket } from "bun";
import type { EventData, EventType } from "../api/types";
import { version } from "../version";
import type { App } from "./app";
import { type Key, lookUp, touchToken } from "./auth";
import type { Sent } from "./store";
import { eventsAfter, frame, inRange, newestSeq } from "./store/events";
import { isDeactivated } from "./store/people";

const PAGE = 500, BEHIND = 1024, STREAMS_OF_ONE_USER = 20, PING = 15_000, SILENT = 3;
type Close = readonly [code: number, reason: string];
const RESET: Close = [1000, "reset"], RESTARTING: Close = [1001, "restarting"], BAD_SINCE: Close = [4400, "bad since"], SIGNED_OUT: Close = [4401, "signed out"];
const DEACTIVATED: Close = [4401, "deactivated"], TOO_SLOW: Close = [4408, "too slow"], TOO_MANY: Close = [4429, "too many streams"];

/** What a socket knows of itself from its request. */
export type Stream = {
  key: Key | undefined;
  since: string | null;
  user: number;
  /** As far as it has looked. */
  seq: number;
  /** `false` while it still reads what it missed from the database. */
  live: boolean;
  /** Frames that wait for a client that reads slowly. */
  behind: number;
  /** Pings since its last answer to one. */
  silent: number;
  counted: boolean;
  ping?: Timer;
};
type Socket = ServerWebSocket<Stream>;
export const newStream = (key: Key | undefined, since: string | null): Stream => ({ key, since, user: 0, seq: 0, live: false, behind: 0, silent: 0, counted: false });

export class Hub {
  readonly #app: App;
  readonly #of = new Map<number, Set<Socket>>();
  constructor(app: App) { this.#app = app; }

  /** Everyone who has a stream open. */
  has(user: number) { return this.#of.has(user); }
  get size() { let n = 0; for (const all of this.#of.values()) n += all.size; return n; }
  *#sockets() { for (const all of this.#of.values()) yield* all; }

  readonly websocket: Bun.WebSocketHandler<Stream> = {
    // What a client says is ignored. The timeout is for one that does not even take what it missed: everything that is sent starts it again.
    maxPayloadLength: 4096, idleTimeout: 45, sendPings: false, backpressureLimit: 64 * 1024 * 1024,
    message: () => {},
    pong: (ws) => { ws.data.silent = 0; },
    open: (ws) => this.#open(ws),
    drain: (ws) => { ws.data.behind = 0; if (!ws.data.live && ws.data.counted) this.#catchUp(ws); },
    close: (ws) => {
      const { data } = ws;
      clearInterval(data.ping);
      if (!data.counted) return;
      data.counted = false;
      const all = this.#of.get(data.user)!;
      all.delete(ws);
      if (!all.size) { this.#of.delete(data.user); this.#app.presence.left(data.user); }
    },
  };

  /** A browser cannot read why an upgrade was refused, so from here on a problem is a close code. */
  #open(ws: Socket) {
    const { data } = ws;
    try {
      if (this.#app.stopping) return ws.close(...RESTARTING);
      const caller = lookUp(this.#app, data.key);
      if (!caller) return ws.close(...SIGNED_OUT);
      touchToken(this.#app, caller);
      data.user = caller.id;
      if (data.since !== null && !/^\d{1,16}$/.test(data.since)) return ws.close(...BAD_SINCE);
      const all = this.#of.get(caller.id) ?? new Set();
      if (all.size >= STREAMS_OF_ONE_USER) return ws.close(...TOO_MANY);
      const since = data.since === null ? undefined : Number(data.since);
      data.seq = since ?? this.#app.store.read(newestSeq);
      if (since !== undefined && !this.#app.store.read((tx) => inRange(tx, since))) {
        this.#say(ws, "reset", {});
        return ws.close(...RESET);
      }
      all.add(ws);
      this.#of.set(caller.id, all);
      data.counted = true;
      this.#app.presence.came(caller.id);
      this.#catchUp(ws);
    } catch (error) {
      this.#app.log(`A stream could not start: ${String(error)}`);
      ws.close(...RESTARTING);
    }
  }

  /** Stored events come from the database until there are none left: then it is live. Nothing can come between, because nothing here waits. */
  #catchUp(ws: Socket) {
    const { data } = ws;
    for (;;) {
      const page = this.#app.store.read((tx) => eventsAfter(tx, data.user, data.seq, PAGE));
      for (const row of page) {
        data.seq = row.seq;
        if (ws.send(frame(row)) === -1) return; // `drain` goes on
      }
      if (page.length < PAGE) break;
    }
    data.seq = this.#app.store.read(newestSeq);
    data.live = true;
    this.#say(ws, "presence", { active_user_ids: this.#app.presence.active() });
    this.#ping(ws);
    data.ping = setInterval(() => {
      if (this.#look(ws)) return;
      if (++data.silent >= SILENT) ws.terminate(); else this.#ping(ws); // 45 seconds without an answer: it is gone
    }, PING);
  }

  #say<T extends EventType>(ws: Socket, type: T, data: EventData<T>, seq?: number) {
    this.#send(ws, JSON.stringify({ ...(seq === undefined ? {} : { seq }), type, at: this.#app.clock.now(), data }));
  }
  /** One that the client's program sees, and one that its library has to answer. */
  #ping(ws: Socket) { this.#say(ws, "ping", { version }, ws.data.seq); ws.ping(); }
  #send(ws: Socket, text: string) {
    const sent = ws.send(text);
    if (sent === 0) ws.close(...TOO_SLOW);
    else if (sent === -1 && ++ws.data.behind > BEHIND) ws.close(...TOO_SLOW); // it comes back with its last seq and reads the rest from the database
  }

  /** Looks the session or token up again, and closes when it is gone. A database that is busy is no sign-out. */
  #look(ws: Socket) {
    try {
      const caller = lookUp(this.#app, ws.data.key);
      if (caller) { touchToken(this.#app, caller); return false; } // a stream may be open for weeks
      ws.close(...(this.#app.store.read((tx) => isDeactivated(tx, ws.data.user)) ? DEACTIVATED : SIGNED_OUT));
      return true;
    } catch { return false; }
  }

  /** What a transaction has put out, right after its commit. */
  heard(events: Sent[], checks: Set<number>) {
    for (const event of events) {
      let text: string | undefined;
      for (const ws of this.#sockets()) {
        const { data } = ws;
        if (!data.live || event.seq <= data.seq) continue;
        data.seq = event.seq;
        if (!event.to || event.to.has(data.user)) this.#send(ws, (text ??= frame(event)));
      }
    }
    for (const user of checks) for (const ws of [...(this.#of.get(user) ?? [])]) this.#look(ws);
  }
  /** What is not stored. `to` left out: everyone. */
  tell<T extends EventType>(type: T, data: EventData<T>, to?: Set<number>) {
    const text = JSON.stringify({ type, at: this.#app.clock.now(), data });
    for (const ws of this.#sockets()) if (ws.data.live && (!to || to.has(ws.data.user))) this.#send(ws, text);
  }
  closeAll() { for (const ws of [...this.#sockets()]) ws.close(...RESTARTING); }
}

const ACTIVE = 10 * 60_000, RECENT = 2 * 60_000, GRACE = 10_000;
/** Who is there: contract.md, section 6, "Presence". In memory; it counts real time, whatever a test says that the clock is. */
export class Presence {
  readonly #app: App;
  /** When somebody last said that they are here. */
  readonly #said = new Map<number, number>();
  /** When their last stream closed. */
  readonly #left = new Map<number, number>();
  /** The demo's people, who are there without a stream. */
  readonly #pinned = new Set<number>();
  #told = "[]";
  #timer: Timer | undefined;
  constructor(app: App) { this.#app = app; }

  pin(users: number[]) { for (const id of users) this.#pinned.add(id); this.#told = JSON.stringify(this.active()); }
  active() {
    const now = performance.now(), here = (id: number) => this.#app.hub.has(id) || now - (this.#left.get(id) ?? -Infinity) < GRACE;
    return [...new Set([...this.#pinned, ...[...this.#said].filter(([id, at]) => now - at < ACTIVE && here(id)).map(([id]) => id)])].sort((a, b) => a - b);
  }
  /** For pushes: whether a client of theirs said so in the last 2 minutes. */
  isRecent(user: number) { return performance.now() - (this.#said.get(user) ?? -Infinity) < RECENT; }
  set(user: number, state: "active" | "away") {
    if (state === "active") this.#said.set(user, performance.now()); else { this.#said.delete(user); this.#pinned.delete(user); }
    this.#look();
  }
  /** They are gone for good: signed out for ever, or deactivated. */
  forget(user: number) { this.set(user, "away"); }
  came(user: number) { this.#left.delete(user); this.#look(); }
  left(user: number) { this.#left.set(user, performance.now()); this.#look(); }

  /** Tells everyone when it has changed, and looks again when the next one runs out. */
  #look() {
    clearTimeout(this.#timer);
    const now = performance.now(), ids = this.active(), text = JSON.stringify(ids);
    if (text !== this.#told) { this.#told = text; this.#app.hub.tell("presence", { active_user_ids: ids }); }
    for (const [id, at] of this.#left) if (now - at >= GRACE) this.#left.delete(id);
    const ends = [...[...this.#said].filter(([id]) => ids.includes(id)).map(([, at]) => at + ACTIVE), ...[...this.#left.values()].map((at) => at + GRACE)];
    if (ends.length) (this.#timer = setTimeout(() => this.#look(), Math.max(0, Math.min(...ends) - now) + 5)).unref();
  }
}
