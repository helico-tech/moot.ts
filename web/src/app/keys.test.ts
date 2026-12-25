import { expect, test } from "bun:test";
import { KEYS, SHORTCUTS } from "./keys";

test("no two shortcuts clash in one place", () => {
  const everywhere = SHORTCUTS[0]!.list.flatMap(({ keys }) => keys);
  expect(everywhere).toEqual([...new Set(everywhere)]);
  for (const { place, list } of SHORTCUTS.slice(1)) {
    const all = [...everywhere, ...list.flatMap(({ keys }) => keys)];
    expect(all, place).toEqual([...new Set(all)]);
  }
});

test("the dialog lists every one that works everywhere", () => {
  expect(SHORTCUTS[0]!.list.flatMap(({ keys }) => keys)).toEqual(expect.arrayContaining(Object.values(KEYS)));
});
