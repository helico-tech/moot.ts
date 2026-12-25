/** search.messages: contract.md, section 6, "Search queries". */
import { expect, test } from "bun:test";
import { type Client, NOW, TestServer } from "./server";

const start = async () => {
  const server = await TestServer.start(), ada = server.person("ada"), ben = server.person("ben");
  return { server, ada, ben, [Symbol.asyncDispose]: () => server.stop() };
};
const say = (who: Client, text: string, more: object = {}) => who.call("message.send", { channel: "general", text, ...more });
const find = async (who: Client, query: string, more: object = {}) => (await who.call("search.messages", { query, ...more })).items.map(({ text }) => text);

test("words, starts of words and phrases", async () => {
  await using s = await start();
  const all = ["Deploy on Friday", "The deployment broke", "On a Friday we deploy", "Café Zoë in the été", "a-b c_d x.y@z.nl", "NOT this OR that", "約束は明日です", "Почему нет", "100% of 3.14", "l'été"];
  for (const text of all) await say(s.ada, text);
  for (const [query, ...found] of [
    ["deploy", 2, 1, 0], ["DEPLOY", 2, 1, 0], ["deployment", 1], ["ploy"], ['"deploy"', 2, 0], ['"on friday"', 0], ['deploy "on friday"', 0], ['"on friday" depl', 0], ["friday on", 2, 0], ['"on fri"'], ["friday broke"],
    ["cafe zoe", 3], ["CAFÉ", 3], ["ete", 9, 3], ["ÉTÉ", 9, 3],
    // Signs part words, and what stands together is found in a row.
    ["a-b", 4], ["b-a"], ["x.y@z", 4], ["z.nl", 4], ["3.14", 8], ["100%", 8], ["l'été", 9],
    // No word is an operator.
    ["NOT that", 5], ["this OR that", 5], ["OR", 5], ["deploy OR broke"], ["deploy NOT friday"], ["deploy AND friday"], ["NEAR(deploy friday)"], ["text:deploy"], ["deploy*", 2, 1, 0], ["*ploy"], ["^deploy", 2, 1, 0], ["{text}: deploy"], ["-deploy", 2, 1, 0], ["(deploy)", 2, 1, 0],
    // A quote that stands alone is dropped, and so is what has no letter or digit.
    ['"on friday', 2, 0], ['deploy"', 2, 1, 0], ['fri"on', 2, 0], ['deploy "" - * 🎉', 2, 1, 0], ['""deploy""', 2, 1, 0], ['"!!" friday', 2, 0],
    ["約束", 6], ["明日"], ["почему", 7], ["почем нет", 7],
  ] as [string, ...number[]][]) expect([query, ...await find(s.ben, query)]).toEqual([query, ...found.map((i) => all[i]!)]);
});

test("the first 10 parts count, and a query has 1 to 200 characters", async () => {
  await using s = await start();
  await say(s.ada, "a b c d e f g h i j");
  expect((await find(s.ben, "a b c d e f g h i j nothing")).length).toBe(1);
  expect((await find(s.ben, "- a b c d e f g h i nothing")).length).toBe(0);
  expect(await s.ben.call("search.messages", { query: "é".repeat(200) })).toMatchObject({ items: [], count: 0, limit: 20 });
  expect(await s.ben.fails("search.messages", { query: "é".repeat(201) })).toMatchObject({ status: 400, code: "invalid", message: "Use at most 200 characters.", field: "query" });
  for (const query of ["", " ", '"', '""', "*", "🎉 -- !", '"?!" "'] ) expect(await s.ben.fails("search.messages", { query })).toMatchObject({ status: 400, code: "invalid", message: "Type a word to search for.", field: "query" });
  for (const input of [{}, { query: 5 }, { query: "a", from: "2026-01-01" }, { query: "a", sort: "new" }]) expect(await s.ben.fails("search.messages", input)).toMatchObject({ status: 400, field: null });
});

test("nothing that somebody types breaks it", async () => {
  await using s = await start();
  await say(s.ada, "deploy the thing");
  const parts = ['"', "*", "(", ")", ":", "^", "+", "-", "{", "}", "\\", "'", ";", ",", " ", "\0", "\n", "\x1a", "\ud800", "\udc00", "🎉", "a", "deploy", "NEAR", "AND", "NOT", "OR", "text", "١", "½", "ß", "\u0301", "ǅ", "𞤀", "%", "_", "--", "/*", "NEAR(a b, 2)"];
  const odd = ['deploy\0thing', '"deploy\0" the', "deploy\0", "\0\"deploy", "a\0b\0c", 'a"*"b', '"a" "b', "' OR 1=1 --", "\"deploy\"* OR \"x", "deploy\u0000\"* OR text:x"];
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n; // the same every time
  for (let i = 0; i < 300; i++) odd.push(Array.from({ length: 1 + next(8) }, () => parts[next(parts.length)]).join(""));
  for (const query of odd) {
    const answer = await s.ben.raw("search.messages", { query });
    await answer.arrayBuffer();
    expect([query, answer.status === 200 || answer.status === 400]).toEqual([query, true]);
  }
  expect(s.server.logged).toEqual([]);
  expect(await find(s.ben, "deploy\0thing")).toEqual(["deploy the thing"]);
});

test("only what the caller can read, whoever they are", async () => {
  await using s = await start();
  const cara = s.server.person("cara"), bot = s.server.bot("bot", s.ada);
  await s.ben.call("channel.create", { name: "plans" });
  await s.ben.call("channel.create", { name: "secret", kind: "private" });
  const dm = await s.ben.call("dm.open", { users: ["cara"] });
  await say(s.ben, "rack open", { channel: "plans" });
  await say(s.ben, "rack hidden", { channel: "secret" });
  await say(s.ben, "rack between us", { channel: dm.id });
  expect(await find(s.ben, "rack")).toEqual(["rack between us", "rack hidden", "rack open"]);
  expect(await find(cara, "rack")).toEqual(["rack between us", "rack open"]);
  for (const who of [s.ada, bot]) {
    const answer = await who.call("search.messages", { query: "rack", limit: 1 });
    expect([answer.items.map(({ text }) => text), answer.truncated, answer.next_cursor]).toEqual([["rack open"], false, null]); // not even that there is more
    expect(await find(who, "hidden")).toEqual([]);
  }
  // Archived, and by who has left.
  await s.ben.call("channel.archive", { channel: "secret" });
  expect(await find(s.ben, "hidden")).toEqual(["rack hidden"]);
  await s.ben.call("channel.leave", { channel: "secret" });
  expect(await find(s.ben, "hidden")).toEqual([]);
});

test("replies are found, and what was deleted or said before is not", async () => {
  await using s = await start();
  const root = await say(s.ada, "Root"), reply = await say(s.ben, "The rack is in", { thread: root.id });
  await s.ada.call("message.react", { message_id: reply.id, emoji: "🎉" });
  expect((await s.ada.call("search.messages", { query: "rack" })).items).toEqual([await s.ada.call("message.show", { message_id: reply.id })]);
  await s.ben.call("message.edit", { message_id: reply.id, text: "The shelf is in" });
  expect([await find(s.ada, "rack"), await find(s.ada, "shelf")]).toEqual([[], ["The shelf is in"]]);
  await s.ada.call("message.delete", { message_id: root.id }); // it still shows, and says nothing
  await s.ben.call("message.delete", { message_id: reply.id });
  expect([await find(s.ada, "root"), await find(s.ada, "shelf")]).toEqual([[], []]);
  const { id } = (await (await s.ada.upload("invoice.pdf", "x")).json()) as { id: number };
  await s.ada.call("message.send", { channel: 1, files: [id] });
  expect(await find(s.ada, "invoice")).toEqual([]); // names of files are not searched
});

test("by channel, author and time", async () => {
  await using s = await start();
  await s.ada.call("channel.create", { name: "plans" });
  await say(s.ada, "rack 1", { channel: "plans" });
  s.server.clock.advance(1000);
  await say(s.ada, "rack 2");
  s.server.clock.advance(1000);
  await say(s.ben, "rack 3");
  for (const [more, ...found] of [
    [{}, 3, 2, 1], [{ channel: "#plans" }, 1], [{ channel: 1 }, 3, 2], [{ author: "@ben" }, 3], [{ author: s.ada.id }, 2, 1], [{ author: "ada", channel: 1 }, 2], [{ from: NOW + 1000 }, 3, 2], [{ to: NOW + 1000 }, 1], [{ from: NOW + 1000, to: NOW + 2000 }, 2],
    [{ from: NOW + 5000 }], [{ from: 2, to: 1 }], [{ from: null, to: null, author: null, channel: null }, 3, 2, 1],
  ] as [object, ...number[]][]) expect([more, ...await find(s.ben, "rack", more)]).toEqual([more, ...found.map((n) => `rack ${n}`)]);
  await s.ada.call("user.deactivate", { user: "ben" });
  expect(await find(s.ada, "rack", { author: "ben" })).toEqual(["rack 3"]);
  expect(await s.ada.fails("search.messages", { query: "rack", author: "zoe" })).toMatchObject({ status: 404, message: "That person doesn’t exist." });
});

test("newest first, in pages that stay in place", async () => {
  await using s = await start();
  s.server.app.store.write((tx) => { for (let i = 1; i <= 101; i++) tx.run("INSERT INTO messages (channel_id, user_id, text, created_at) VALUES (1, 1, 'rack', 1)"); });
  const ids = async (more: object) => { const { items, truncated, next_cursor } = await s.ben.call("search.messages", { query: "rack", ...more }); return [items.map(({ id }) => id), truncated, next_cursor] as const; };
  const [first, more, cursor] = await ids({ limit: 2 });
  expect([first, more, cursor]).toEqual([[101, 100], true, "100"]);
  await say(s.ada, "rack");
  await s.ada.call("message.delete", { message_id: 100 });
  expect((await ids({ limit: 2, cursor }))[0]).toEqual([99, 98]);
  expect(await ids({ limit: 2, cursor: "3" })).toEqual([[2, 1], false, null]);
  expect((await ids({}))[0].length).toBe(20);
  expect(await s.ben.call("search.messages", { query: "rack", limit: 5000 })).toMatchObject({ limit: 100, count: 100, truncated: true });
  expect(await s.ben.fails("search.messages", { query: "rack", limit: 0 })).toMatchObject({ status: 400, field: "limit" });
  for (const wrong of ["", "x", "0", "-1", "1.5", "9".repeat(17), "1 OR 1"]) expect(await s.ben.fails("search.messages", { query: "rack", cursor: wrong })).toMatchObject({ status: 400, field: "cursor" });
});
