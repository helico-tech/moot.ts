import { gemoji } from "gemoji";
import { expect, test } from "bun:test";
import { prepare, recentEmoji, searchEmoji, spoken } from "./emoji";

const all = prepare(gemoji), found = (typed: string, recent?: string[]) => searchEmoji(all, typed, recent);

test("the groups are Unicode's, in its order", () => {
  expect([...new Set(all.map(({ group }) => group))]).toEqual(["Smileys and people", "Animals and nature", "Food and drink", "Travel and places", "Activities", "Objects", "Symbols", "Flags"]);
});

test("the short name comes first, then what starts with the text, then a later word, then the keywords", () => {
  expect(found("heart")[0]!.emoji).toBe("❤️");
  const names = found("cat").map((one) => one.names);
  expect(names[0]).toContain("cat");
  const starts = names.findLastIndex((of) => of.some((name) => name.startsWith("cat"))), later = names.findIndex((of) => !of.some((name) => name.startsWith("cat")));
  expect(starts).toBeLessThan(later);
  expect(found("bicycle")[0]!.emoji).toBe("🚲"); // a keyword that is the very word, before no_bicycles
  expect(found("happy").length).toBeGreaterThan(0); // no short name has it
});

test("capitals, colons and spaces do not matter, and nonsense finds nothing", () => {
  expect(found(":TADA:")[0]!.emoji).toBe("🎉");
  expect(found("thumbs up").map(spoken)).toEqual(found("thumbs_up").map(spoken));
  expect(found("zzzz")).toEqual([]);
});

test("one that is in use comes before the others that fit as well", () => {
  expect(found("ta", recentEmoji())[0]!.names).toContain("tada");
  expect(recentEmoji()).toEqual(["👍", "🎉", "👀", "✅", "❤️", "😂"]);
});
