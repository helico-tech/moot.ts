import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { claim, draft, keepDraft, keptList } from "./drafts";
import { forget, keep, kept } from "./kept";

beforeEach(() => {
  const all: Record<string, string> = {};
  // The keys of the real one are properties of it too, which `forget` relies on.
  Object.defineProperties(all, {
    getItem: { value: (key: string) => all[key] ?? null },
    setItem: { value: (key: string, value: string) => { all[key] = value; } },
    removeItem: { value: (key: string) => { delete all[key]; } },
  });
  vi.stubGlobal("localStorage", all);
});
afterEach(() => vi.unstubAllGlobals());

test("a conversation and each thread in it have a draft of their own, and an empty one goes", () => {
  claim(1);
  keepDraft("in the channel", 7);
  keepDraft("in the thread", 7, 42);
  expect([draft(7), draft(7, 42), draft(8)]).toEqual(["in the channel", "in the thread", ""]);
  keepDraft("  ", 7);
  expect(kept("draft.7")).toBeNull();
});

test("somebody else who signs in gets no drafts, and who comes back finds theirs", () => {
  keep("theme", "dark");
  claim(1);
  keepDraft("a secret", 7);
  claim(1);
  expect(draft(7)).toBe("a secret");
  claim(2);
  expect(draft(7)).toBe("");
  expect(kept("theme")).toBe("dark");
});

test("after signing out nothing is written any more", () => {
  claim(1);
  forget();
  keepDraft("too late", 7);
  expect(draft(7)).toBe("");
});

test("what is kept and broken counts as nothing", () => {
  keep("emoji", "{");
  expect(keptList("emoji")).toEqual([]);
  keep("emoji", "3");
  expect(keptList("emoji")).toEqual([]);
});
