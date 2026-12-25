/** What `vi` of Vitest has and Bun's has not. */
import { vi } from "bun:test";

const before = new Map<string, PropertyDescriptor | undefined>();
Object.assign(vi, {
  stubGlobal(name: string, value: unknown) {
    if (!before.has(name)) before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  },
  async waitFor<T>(check: () => T | Promise<T>, { timeout = 1000, interval = 10 } = {}): Promise<T> {
    for (const end = performance.now() + timeout; ; await Bun.sleep(interval)) {
      try { return await check(); } catch (error) { if (performance.now() > end) throw error; }
    }
  },
  unstubAllGlobals() {
    for (const [name, old] of before) old ? Object.defineProperty(globalThis, name, old) : delete (globalThis as Record<string, unknown>)[name];
    before.clear();
  },
});
