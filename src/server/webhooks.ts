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
  readonly #tasks = new Set<number>();
  #news = Promise.withResolvers<void>();
  readonly #end = new AbortController();
  /** How long to wait before each new try. A test makes it short. */
  again: readonly number[] = AGAIN;
  constructor(app: App, on: boolean) { this.#app = app; this.#on = on; }

  start() { if (this.#on) for (const { id, kind } of this.#app.store.read(webhooks)) if (kind === "outgoing") this.add(id); }
  add(id: number) {
    if (!this.#on || this.#tasks.has(id)) return;
    this.#tasks.add(id);
    this.#follow(id).catch((error: unknown) => this.#app.log(`Webhook ${id} stopped: ${String(error)}`)).finally(() => this.#tasks.delete(id));
  }
  /** Something has happened, or one was deleted. */
  wake() { this.#news.resolve(); this.#news = Promise.withResolvers(); }
  stop() { this.#end.abort(); this.wake(); }

  async #follow(id: number) {
    const { store } = this.#app;
    let at: number | undefined, tries = 0;
    while (!this.#end.signal.aborted) {
      const news = this.#news.promise;
      const next = store.read((tx) => {
        const hook = outgoing(tx, id);
        if (!hook) return;
        const newest = newestSeq(tx), oldest = oldestSeq(tx), kept = hook.cursor_seq!;
        // Older than the events there are, or newer (a backup was put back): from the oldest there is.
        const from = Math.max(at ?? kept, 0), since = from < oldest - 1 || from > newest ? oldest - 1 : from;
        const may = isActiveAdmin(tx, hook.created_by), event = may ? nextPublic(tx, since) : undefined;
        return { hook, event, kept, end: newest };
      });
      if (!next) return;
      const { hook, event, kept, end } = next;
      if (!event) {
        at = end;
        if (end - kept >= LAZY || end < kept) store.write((tx) => moveCursor(tx, id, end));
        await news;
        continue;
      }
      const why = await this.#send(hook.url!, hook.secret!, event);
      if (this.#end.signal.aborted) return;
      if (why === undefined) {
        at = event.seq;
        tries = 0;
        store.write((tx) => moveCursor(tx, id, event.seq));
        continue;
      }
      this.#app.log(`Webhook ${id} did not take event ${event.seq}: ${why}`);
      const wait = this.again[Math.min(tries++, this.again.length - 1)]!, until = performance.now() + wait;
      while (performance.now() < until && !this.#end.signal.aborted) {
        const more = this.#news.promise; // it may have been deleted
        await Promise.race([Bun.sleep(until - performance.now()), more]);
        if (!store.read((tx) => outgoing(tx, id))) return;
      }
    }
  }
  /** Why it did not arrive. The answer's body is not read. */
  async #send(url: string, secret: string, event: EventRow): Promise<string | undefined> {
    const body = frame(event);
    try {
      const answer = await fetch(url, {
        method: "POST", redirect: "manual", body, signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT), this.#end.signal]),
        headers: { "content-type": "application/json", "user-agent": `moot/${version}`, "x-moot-event": event.type, "x-moot-signature": signature(secret, body, Math.floor(Date.now() / 1000)) },
      });
      void answer.body?.cancel();
      return answer.ok ? undefined : `it answered ${answer.status}`;
    } catch (error) { return (error as Error).name === "TimeoutError" ? "no answer in time" : "it cannot be reached"; }
  }
}
