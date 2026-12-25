/** How often somebody may ask: token buckets in memory. The table is in contract.md, section 6. */
import type { Cx } from "./auth";
import { Fail } from "./fail";
import { handleOrNone } from "./text";

/** A bucket holds `size`, and gets one back each `every` ms. */
type Rate = { size: number; every: number };
const PASSWORD = { size: 10, every: 60_000 }, PASSWORDS = { size: 30, every: 20_000 }, LINK = { size: 120, every: 1000 }, WRITER = { size: 30, every: 1000 };
const SEARCH = { size: 20, every: 500 }, UPLOAD = { size: 60, every: 1000 }, HOOK = { size: 30, every: 1000 }, OTHER = { size: 300, every: 50 };

export class Limits {
  readonly #on: boolean;
  /** When each bucket is full again. One that is full is dropped, so made-up names do not fill the memory. */
  readonly #full = new Map<string, number>();
  constructor(on: boolean) { this.#on = on; }

  /** Takes one from each bucket, or says how long to wait and takes none. */
  #take(all: [string, Rate][]) {
    if (!this.#on) return;
    const now = performance.now();
    if (this.#full.size > 10_000) for (const [key, at] of this.#full) if (at <= now) this.#full.delete(key);
    let wait = 0;
    for (const [key, { size, every }] of all) wait = Math.max(wait, (this.#full.get(key) ?? 0) + every - now - size * every);
    if (wait > 0) throw tooMany(wait);
    for (const [key, { every }] of all) this.#full.set(key, Math.max(this.#full.get(key) ?? 0, now) + every);
  }

  check({ address, caller }: Cx, op: string, input: unknown, handleOf: (id: number) => string) {
    const key = caller ? `${caller.key.kind} ${caller.key.id}` : `nobody ${address}`;
    if (op === "auth.login") return this.#take([[`password ${address} ${handleOrNone((input as { handle?: unknown } | null)?.handle)}`, PASSWORD], [`passwords ${address}`, PASSWORDS]]);
    if (op === "auth.change_password" && caller) return this.#take([[`password ${address} ${handleOf(caller.id)}`, PASSWORD]]);
    if (["setup.complete", "invite.show", "invite.accept", "auth.reset_password"].includes(op)) return this.#take([[`link ${address}`, LINK]]);
    if (op === "message.send" && caller) return this.#take([[`writer ${caller.id}`, WRITER]]);
    if (op === "search.messages" && caller) return this.#take([[`search ${caller.id}`, SEARCH]]);
    this.#take([[key, OTHER]]);
  }
  upload(user: number) { this.#take([[`upload ${user}`, UPLOAD]]); }
  hook(id: number) { this.#take([[`hook ${id}`, HOOK]]); }
}

/** `retry_after` is rounded up, so whoever waits that long gets through. The sentence is rounded up further: nobody counts 47 seconds. */
function tooMany(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  const [n, unit] = seconds <= 10 ? [seconds, "second"] : seconds <= 50 ? [Math.ceil(seconds / 10) * 10, "second"] : [Math.ceil(seconds / 60), "minute"];
  const fail = new Fail("rate_limited", `Too many tries. Wait ${n} ${unit}${n === 1 ? "" : "s"} and try again.`);
  fail.retryAfter = seconds;
  return fail;
}
