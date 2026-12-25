import "bun:test";
declare module "bun:test" {
  interface VitestLike { stubGlobal(name: string, value: unknown): void; unstubAllGlobals(): void; waitFor<T>(check: () => T | Promise<T>, options?: { timeout?: number; interval?: number }): Promise<T> }
  export const vi: VitestLike & typeof import("bun:test").jest;
}
