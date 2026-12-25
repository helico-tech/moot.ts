/** Outgoing webhooks: contract.md, section 8. Each has a task of its own, so a slow receiver delays nothing else. */
import { CryptoHasher } from "bun";
import { version } from "../version";
import type { App } from "./app";
import { type EventRow, frame, isActiveAdmin, moveCursor, newestSeq, nextPublic, oldestSeq, outgoing, webhooks } from "./store/events";

const AGAIN = [5000, 30_000, 120_000, 600_000, 1_800_000], TIMEOUT = 10_000;
/** How far the place moves in memory before it is written down: most events are for others. */
const LAZY = 1000;

export const signature = (secret: string, body: string, seconds: number) => `t=${seconds},v1=${new CryptoHasher("sha256", secret).update(`${seconds}.${body}`).digest("hex")}`;

export class Webhooks {
  readonly #app: App;
  readonly #on: boolean;
  /** What stops each one. A deleted one stops at once: SQLite can give its id to a new webhook. */
  readonly #tasks = new Map<number, AbortController>();
  #news = Promise.withResolvers<void>();
  readonly #end = new AbortController();
  /** How long to wait before each new try. A test makes it short. */
  again: readonly number[] = AGAIN;
  constructor(app: App, on: boolean) { this.#app = app; this.#on = on; }

  start() { if (this.#on) for (const { id, kind } of this.#app.store.read(webhooks)) if (kind === "outgoing") this.add(id); }
  add(id: number) {
    if (!this.#on || this.#tasks.has(id)) return;
    const task = new AbortController();
    this.#tasks.set(id, task);
    void this.#keep(id, AbortSignal.any([this.#end.signal, task.signal]));
  }
  remove(id: number) { this.#tasks.get(id)?.abort(); this.#tasks.delete(id); this.wake(); }
  /** For as long as the webhook exists, also when the database could not be written for a while. */
  async #keep(id: number, end: AbortSignal) {
    while (!end.aborted) {
      try { return await this.#follow(id, end); } catch (error) {
        if (end.aborted) return;
        this.#app.log(`Webhook ${id} starts again: ${String(error)}`);
        await this.#pause(this.again[0]!, end);
      }
    }
  }
  #pause(ms: number, end: AbortSignal) {
    return new Promise<void>((go) => { const timer = setTimeout(go, ms); end.addEventListener("abort", () => { clearTimeout(timer); go(); }, { once: true }); });
  }
  /** Something has happened, or one was deleted. */
  wake() { this.#news.resolve(); this.#news = Promise.withResolvers(); }
  stop() { this.#end.abort(); this.wake(); }

  async #follow(id: number, end: AbortSignal) {
    const { store } = this.#app;
    let at: number | undefined, tries = 0;
    while (!end.aborted) {
      const news = this.#news.promise;
      const next = store.read((tx) => {
        const hook = outgoing(tx, id);
        if (!hook) return;
        const newest = newestSeq(tx), oldest = oldestSeq(tx), kept = hook.cursor_seq!;
        // Older than the events there are, or newer (a backup was put back): from the oldest there is.
        const from = Math.max(at ?? kept, 0), since = from < oldest - 1 || from > newest ? oldest - 1 : from;
        const may = isActiveAdmin(tx, hook.created_by), event = may ? nextPublic(tx, since) : undefined;
        return { hook, event, kept, newest, lazy: may ? LAZY : 1 }; // what is skipped stays skipped
      });
      if (!next) return;
      const { hook, event, kept, newest, lazy } = next;
      if (!event) {
        at = newest;
        if (newest - kept >= lazy || newest < kept) store.write((tx) => moveCursor(tx, id, newest));
        await news;
        continue;
      }
      const why = await this.#send(hook.url!, hook.secret!, event, end);
      if (end.aborted) return;
      if (why === undefined) {
        at = event.seq;
        tries = 0;
        store.write((tx) => moveCursor(tx, id, event.seq));
        continue;
      }
      this.#app.log(`Webhook ${id} did not take event ${event.seq}: ${why}`);
      await this.#pause(this.again[Math.min(tries++, this.again.length - 1)]!, end);
    }
  }
  /** Why it did not arrive. The answer's body is not read. */
  async #send(url: string, secret: string, event: EventRow, end: AbortSignal): Promise<string | undefined> {
    const body = frame(event);
    try {
      const answer = await fetch(url, {
        method: "POST", redirect: "manual", body, signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT), end]),
        headers: { "content-type": "application/json", "user-agent": `moot/${version}`, "x-moot-event": event.type, "x-moot-signature": signature(secret, body, Math.floor(Date.now() / 1000)) },
      });
      void answer.body?.cancel();
      return answer.ok ? undefined : `it answered ${answer.status}`;
    } catch (error) { return (error as Error).name === "TimeoutError" ? "no answer in time" : "it cannot be reached"; }
  }
}
