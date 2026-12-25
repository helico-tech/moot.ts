/** The time. In a test it stands still, and moves only when it is told to. */
export class Clock {
  #at: number | undefined;
  constructor(at?: number) { this.#at = at; }
  now() { return this.#at ?? Date.now(); }
  advance(ms: number) { this.#at = this.now() + ms; }
  /** Another time, or with nothing the real one again. */
  set(at: number | undefined) { this.#at = at; }
  get isTest() { return this.#at !== undefined; }
}
