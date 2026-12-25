import { expect, test } from "bun:test";
import type { Schema } from "@/api/client";
import { suggestChannels, suggestPeople } from "./suggest";

const find = { startsWith: (text: string, word: string) => text.toLowerCase().startsWith(word.toLowerCase()), contains: (text: string, word: string) => text.toLowerCase().includes(word.toLowerCase()) };
const user = (id: number, handle: string, name: string, more: Partial<Schema<"User">> = {}): Schema<"User"> => ({ id, kind: "human", handle, name, role: "member", status: "", avatar_url: null, created_at: 0, deactivated_at: null, ...more });
const team = [user(1, "mia", "Mia Larsen"), user(2, "tom", "Tom Becker"), user(3, "ben", "Ben Okafor"), user(4, "berta", "Berta Lund"), user(5, "noor", "Noor Berg", { deactivated_at: 9 })];
const asked = (word: string, inside = new Set([1, 2, 3])) => suggestPeople(team, inside, 1, word, "#general", find).map(({ label, note }) => [label, note]);

test("the people of the channel come first, then the others, and everyone last", () => {
  expect(asked("be")).toEqual([["Ben Okafor", "@ben"], ["Tom Becker", "@tom"], ["Berta Lund", "not in this channel"]]);
  expect(asked("").at(-1)).toEqual(["@channel", "Everyone in #general"]);
  expect(asked("CH")).toEqual([["@channel", "Everyone in #general"]]);
});

test("neither I nor somebody who has gone is offered, and a direct message has no @channel", () => {
  expect(asked("mia")).toEqual([]);
  expect(asked("noor")).toEqual([]);
  expect(suggestPeople(team, undefined, 1, "", undefined, find).map(({ text }) => text)).toEqual(["@ben ", "@berta ", "@tom "]);
});

test("a channel is found by each part of its name, and an archived one is not", () => {
  const channel = (id: number, name: string, archived_at: number | null = null) => ({ id, name, archived_at, kind: "public" }) as Schema<"Channel">;
  const all = [channel(1, "new-website"), channel(2, "website"), channel(3, "allweb"), channel(4, "web-old", 1)];
  expect(suggestChannels(all, "web", find).map(({ text }) => text)).toEqual(["#new-website ", "#website ", "#allweb "]);
});
