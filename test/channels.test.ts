/** Channels, direct messages, and what is unread in them. contract.md, sections 4 and 6. */
import { describe, expect, test } from "bun:test";
import type { Op } from "../src/api/ops";
import { type Client, heard, hiddenFromOutsiders, noSuchChannel, NOW, TestServer, types } from "./server";

const start = async () => {
  const server = await TestServer.start(), ada = server.person("ada"), ben = server.person("ben"), cara = server.person("cara");
  return { server, ada, ben, cara, [Symbol.asyncDispose]: () => server.stop() };
};
/** As the others see it. */
const without = ({ me: _, ...channel }: any) => channel;
const say = (who: Client, channel: string | number, text = "Hello", more: object = {}) => who.call("message.send", { channel, text, ...more });
const placeOf = async (who: Client, channel: string | number) => (await who.call("channel.show", { channel })).me!;
const counts = async (who: Client, channel: string | number) => { const { unread_count, mention_count, unread_thread_ids } = await placeOf(who, channel); return [unread_count, mention_count, unread_thread_ids]; };

test("nobody gets anything without signing in", async () => {
  await using server = await TestServer.start();
  server.person("ada");
  const nobody = server.nobody(), channel = "general";
  const inputs: [Op, object][] = [
    ["channel.create", { name: "x" }], ["channel.list", {}], ["channel.show", { channel }], ["channel.update", { channel, topic: "x" }], ["channel.archive", { channel }], ["channel.unarchive", { channel }],
    ["channel.join", { channel }], ["channel.leave", { channel }], ["channel.members", { channel }], ["channel.add_member", { channel, user: 1 }], ["channel.remove_member", { channel, user: 1 }],
    ["channel.mark_read", { channel }], ["channel.set_notify", { channel }], ["dm.open", { users: [1] }], ["message.send", { channel, text: "x" }], ["message.list", { channel }], ["message.show", { message_id: 1 }],
    ["message.edit", { message_id: 1, text: "x" }], ["message.delete", { message_id: 1 }], ["message.react", { message_id: 1, emoji: "🎉" }], ["message.unreact", { message_id: 1, emoji: "🎉" }],
    ["search.messages", { query: "x" }], ["file.show", { file_id: 1 }], ["file.delete", { file_id: 1 }], ["typing.start", { channel }], ["webhook.create", { kind: "outgoing" }], ["webhook.list", {}], ["webhook.delete", { webhook_id: 1 }],
  ];
  // Also when the input is wrong: that comes later.
  for (const [op, input] of inputs) for (const one of [input, { nonsense: 1 }]) expect(await nobody.fails(op, one)).toMatchObject({ status: 401, code: "unauthorized", message: "Sign in to go on." });
});

describe("a private channel is unknown to those who are not in it, and what is no channel is not found", () => {
  const all: [Op, object?][] = [
    ["channel.show"], ["channel.update", { topic: "x" }], ["channel.archive"], ["channel.unarchive"], ["channel.join"], ["channel.leave"], ["channel.members"], ["channel.add_member", { user: 1 }],
    ["channel.remove_member", { user: 1 }], ["channel.mark_read"], ["channel.set_notify", { notify: "all" }], ["message.send", { text: "x" }], ["message.list"], ["search.messages", { query: "x" }], ["typing.start"],
  ];
  for (const [op, input] of all) test(op, async () => { await hiddenFromOutsiders(op, input); await noSuchChannel(op, input); });
  test("webhook.create", () => hiddenFromOutsiders("webhook.create", { kind: "incoming", name: "Deploys" }));
});

describe("channel.create", () => {
  test("everyone hears of a public one, and who is in it hears who joined", async () => {
    await using s = await start();
    let made: any;
    const [hers, his] = await heard(s.server, [s.ada, s.ben], async () => { made = await s.ada.call("channel.create", { name: " #Next  Plans", topic: " What we\n build " }); });
    const me = { channel_id: 2, last_read_id: 0, notify: null, unread_count: 0, mention_count: 0, unread_thread_ids: [], counted_to: 0 };
    expect(made).toEqual({
      id: 2, kind: "public", name: "next-plans", topic: "What we build", created_by: s.ada.id, created_at: NOW, archived_at: null, member_count: 1, member_ids: null, last_message_id: null, last_message_at: null, me,
    });
    const created: unknown = { type: "channel.created", data: { channel: { ...without(made), member_count: 0 } } };
    expect(hers as unknown).toEqual([created, { type: "member.joined", data: { channel: without(made), user_id: s.ada.id, by_id: s.ada.id } }, { type: "read.updated", data: { membership: me } }]);
    expect(his as unknown).toEqual([created]);
    expect((await s.ada.call("client.boot")).channels[1]).toEqual(made);
    expect(await s.ben.call("channel.show", { channel: "next-plans" })).toEqual(without(made));
  });
  test("nobody else hears of a private one, and a bot can make one", async () => {
    await using s = await start();
    const bot = s.server.bot("bot", s.ada);
    const [its, hers] = await heard(s.server, [bot, s.ada], async () => { expect(await bot.call("channel.create", { name: "money", kind: "private" })).toMatchObject({ kind: "private", topic: "", created_by: bot.id }); });
    expect(types(its!)).toEqual(["channel.created", "member.joined", "read.updated"]);
    expect(hers).toEqual([]);
  });
  test("a name has one form", async () => {
    await using s = await start();
    for (const [typed, name] of [["  #Summer \t Fair\u3000 2025 ", "summer-fair-2025"], ["# plans", "plans"], ["2nd_floor-", "2nd_floor-"], ["ÉTÉ", "été"], ["田中", "田中"], ["أفكار", "أفكار"], ["é".repeat(80), "é".repeat(80)]]) {
      expect((await s.ada.call("channel.create", { name: typed! })).name).toBe(name!);
      expect((await s.ada.call("channel.show", { channel: `#${name}` })).name).toBe(name!);
    }
    const letters = "Use letters, numbers, dashes and underscores.", first = "Start with a letter or a number.", one = "Use at least one letter.";
    for (const [typed, message] of [[" ", "Enter a name."], [" # ", "Enter a name."], ["##plans", letters], ["plans!", letters], ["a.b", letters], ["a/b", letters], ["<b>", letters], ["a\u200bb", letters], ["🚲", letters], ["\ud800a", letters],
      ["é".repeat(81), "Use at most 80 characters."], ["-plans", first], ["_a", first], ["2025", one], ["20-25", one]]) {
      expect(await s.ada.fails("channel.create", { name: typed })).toMatchObject({ status: 400, code: "invalid", message, field: "name" });
    }
  });
  test("a topic has 300 characters", async () => {
    await using s = await start();
    expect((await s.ada.call("channel.create", { name: "plans", topic: ` ${"🚲".repeat(300)} ` })).topic).toBe("🚲".repeat(300));
    expect(await s.ada.fails("channel.create", { name: "more", topic: "é".repeat(301) })).toMatchObject({ status: 400, message: "Use at most 300 characters.", field: "topic" });
    for (const input of [{}, { name: "more", kind: "dm" }, { name: "more", members: [1] }, { name: 5 }]) expect(await s.ada.fails("channel.create", input)).toMatchObject({ code: "invalid", field: null });
  });
  test("a name is taken by an archived one, and by one that is hidden", async () => {
    await using s = await start();
    await s.ada.call("channel.create", { name: "old" });
    await s.ada.call("channel.archive", { channel: "old" });
    await s.ada.call("channel.create", { name: "money", kind: "private" });
    const [his] = await heard(s.server, [s.ben], async () => {
      for (const name of ["General", "#old", "money"]) {
        expect(await s.ben.fails("channel.create", { name })).toMatchObject({ status: 409, code: "conflict", message: `There is already a channel called #${name.toLowerCase().replace("#", "")}.`, field: "name" });
        expect((await s.ben.fails("channel.update", { channel: "general", name: name === "General" ? "old" : name })).status).toBe(409);
      }
    });
    expect(his).toEqual([]);
  });
});

test("channel.show finds a channel by its id, its name, #name and digits", async () => {
  await using s = await start();
  const plans = await s.ada.call("channel.create", { name: "plans" });
  for (const channel of [plans.id, "plans", "#Plans", " #plans ", String(plans.id)]) expect(await s.ada.call("channel.show", { channel })).toEqual(plans);
  expect((await s.ada.fails("channel.show", { channel: `#${plans.id}` })).code).toBe("not_found"); // that is a name, and no name is digits
});

test("channel.list: the public ones and your own, archived ones only when you ask, in pages", async () => {
  await using s = await start();
  for (const [who, name, kind] of [[s.ada, "old", "public"], [s.ada, "plans", "public"], [s.ada, "money", "private"], [s.ben, "his", "private"]] as const) await who.call("channel.create", { name, kind });
  await s.ada.call("channel.archive", { channel: "old" });
  const dm = await s.ben.call("dm.open", { users: ["ada"] }), rows = (list: { items: { name: string | null; me?: unknown }[] }) => list.items.map(({ name, me }) => [name, !!me]);
  const list = await s.ben.call("channel.list");
  expect(rows(list)).toEqual([["general", true], ["plans", false], ["his", true], [null, true]]);
  expect({ ...list, items: 0 } as unknown).toEqual({ items: 0, count: 4, limit: 200, truncated: false, next_cursor: null });
  for (const channel of list.items) expect(await s.ben.call("channel.show", { channel: channel.id })).toEqual(channel);
  expect(list.items.filter((channel) => "me" in channel).length).toBe(3); // left out, and not null
  expect(rows(await s.ben.call("channel.list", { archived: true }))).toEqual([["general", true], ["old", false], ["plans", false], ["his", true], [null, true]]);
  expect(rows(await s.cara.call("channel.list"))).toEqual([["general", true], ["plans", false]]);

  const first = await s.ben.call("channel.list", { limit: 2 });
  expect([rows(first), first.truncated]).toEqual([[["general", true], ["plans", false]], true]);
  await s.ada.call("channel.archive", { channel: "plans" }); // what happens meanwhile makes no page skip one
  const last = await s.ben.call("channel.list", { limit: 2, cursor: first.next_cursor });
  expect([last.items.map(({ id }) => id).at(-1), last.count, last.truncated, last.next_cursor]).toEqual([dm.id, 2, false, null]);
  for (const [input, field] of [[{ limit: 0 }, "limit"], [{ cursor: "x" }, "cursor"], [{ cursor: "" }, "cursor"], [{ cursor: "9".repeat(16) }, "cursor"], [{ archived: "yes" }, null], [{ limit: -1 }, null]]) expect(await s.ben.fails("channel.list", input)).toMatchObject({ code: "invalid", field });
  expect((await s.ben.call("channel.list", { limit: 1001 })).limit).toBe(1000);
});

describe("channel.update", () => {
  test("whoever is in it can, and everyone hears", async () => {
    await using s = await start();
    const plans = await s.ada.call("channel.create", { name: "plans", topic: "What we build" });
    await s.ben.call("channel.join", { channel: "plans" });
    const now = { ...plans, member_count: 2, name: "road-map" };
    const [hers] = await heard(s.server, [s.cara], async () => {
      expect(await s.ben.call("channel.update", { channel: "plans", name: "Road map" })).toMatchObject({ name: "road-map", topic: "What we build" });
      expect(await s.ada.call("channel.update", { channel: "road-map", topic: " Next  year" })).toEqual({ ...now, topic: "Next year" });
      // What it is already: that works, and there is nothing to tell.
      for (const input of [{}, { name: "#Road  Map" }, { topic: "Next year", name: "road-map" }, { name: null }]) expect(await s.ada.call("channel.update", { channel: plans.id, ...input })).toEqual({ ...now, topic: "Next year" });
      expect(await s.ada.call("channel.update", { channel: plans.id, topic: "" })).toEqual({ ...now, topic: "" });
    });
    expect(types(hers!)).toEqual(["channel.updated", "channel.updated", "channel.updated"]);
    expect(hers![2]!.data).toEqual({ channel: without({ ...now, topic: "" }) });
    await s.cara.call("channel.create", { name: "plans" }); // free again
  });
  test("of a private one only its people hear", async () => {
    await using s = await start();
    await s.ben.call("channel.create", { name: "money", kind: "private" });
    const [his, hers] = await heard(s.server, [s.ben, s.ada], () => s.ben.call("channel.update", { channel: "money", topic: "x" }));
    expect([types(his!), hers]).toEqual([["channel.updated"], []]);
  });
  test("not by who only looks, not when it is archived, and not a direct message", async () => {
    await using s = await start();
    await s.ben.call("channel.create", { name: "plans" });
    for (const who of [s.ada, s.cara]) expect(await who.fails("channel.update", { channel: "plans", name: "general" })).toMatchObject({ status: 403, code: "forbidden", message: "Join #plans first." });
    await s.ben.call("channel.archive", { channel: "plans" });
    expect(await s.ben.fails("channel.update", { channel: "plans", topic: "x" })).toMatchObject({ status: 409, code: "conflict", message: "#plans is archived." });
    const dm = await s.ben.call("dm.open", { users: ["cara"] });
    expect(await s.ben.fails("channel.update", { channel: dm.id, name: "x" })).toMatchObject({ status: 400, code: "invalid", message: "This is a direct message." });
    // The input comes before the channel.
    expect(await s.ben.fails("channel.update", { channel: 999, name: "" })).toMatchObject({ status: 400, field: "name" });
    expect(await s.ben.fails("channel.update", { channel: 999, topic: "é".repeat(301) })).toMatchObject({ status: 400, field: "topic" });
  });
});

describe("an archived channel", () => {
  test("is closed by who made it or an admin, and opened by an admin only", async () => {
    await using s = await start();
    const plans = await s.ben.call("channel.create", { name: "plans" });
    await s.cara.call("channel.join", { channel: "plans" });
    await s.cara.call("channel.create", { name: "fair" });
    expect(await s.cara.fails("channel.archive", { channel: "plans" })).toMatchObject({ status: 403, message: "Only an admin can do this, or the person who made #plans." });
    const closed = { ...plans, member_count: 2, archived_at: NOW };
    const [hers] = await heard(s.server, [s.cara], async () => {
      expect(await s.ben.call("channel.archive", { channel: "plans" })).toEqual(closed);
      expect(await s.ada.call("channel.archive", { channel: "fair" })).not.toHaveProperty("me"); // an admin need not be in it
      s.server.clock.advance(60_000);
      expect(await s.ben.call("channel.archive", { channel: "plans" })).toEqual(closed);
    });
    expect(types(hers!)).toEqual(["channel.archived", "channel.archived"]);
    expect(hers![0]!.data).toEqual({ channel: without(closed) });
    for (const channel of ["plans", "nothing"]) expect(await s.ben.fails("channel.unarchive", { channel })).toMatchObject({ status: 403, message: "Only an admin can do this." });
    const [his] = await heard(s.server, [s.ben], async () => { for (let i = 0; i < 2; i++) expect((await s.ada.call("channel.unarchive", { channel: "plans" })).archived_at).toBeNull(); });
    expect(his as unknown).toEqual([{ type: "channel.unarchived", data: { channel: without({ ...closed, archived_at: null }) } }]);
  });
  test("can be read, searched, left and marked read; its messages can be deleted, and all else is a conflict", async () => {
    await using s = await start();
    await s.ben.call("channel.create", { name: "plans" });
    await s.cara.call("channel.join", { channel: "plans" });
    const first = await say(s.ben, "plans", "The rack"), file = (await (await s.ben.upload("a.txt", "x")).json()) as { id: number };
    const second = await say(s.ben, "plans", "With a file", { files: [file.id] });
    await s.cara.call("message.react", { message_id: first.id, emoji: "🎉" });
    await s.ben.call("channel.archive", { channel: "plans" });
    const channel = "plans", message_id = first.id, closed: [Op, object][] = [
      ["message.send", { channel, text: "x" }], ["message.send", { channel, text: "x", thread: first.id }], ["message.edit", { message_id, text: "x" }], ["message.react", { message_id, emoji: "🎉" }], ["message.unreact", { message_id, emoji: "🎉" }],
      ["channel.update", { channel, topic: "x" }], ["channel.join", { channel }], ["channel.add_member", { channel, user: "ada" }], ["typing.start", { channel }],
    ];
    const got = await s.ben.hears(async () => { for (const [op, input] of closed) expect(await s.ben.fails(op, input)).toMatchObject({ status: 409, code: "conflict", message: "#plans is archived." }); });
    expect(got).toEqual([]);
    expect(await s.ada.fails("webhook.create", { kind: "incoming", name: "x", channel })).toMatchObject({ status: 403 }); // not in it: that comes first
    expect((await s.ada.call("message.list", { channel })).count).toBe(2);
    expect((await s.ada.call("search.messages", { query: "rack" })).count).toBe(1);
    expect((await s.ada.call("channel.members", { channel })).count).toBe(2);
    expect((await s.cara.call("channel.mark_read", { channel })).unread_count).toBe(0);
    expect((await s.cara.call("channel.set_notify", { channel, notify: "none" })).notify).toBe("none");
    await s.ben.call("file.delete", { file_id: file.id });
    await s.ben.call("message.delete", { message_id: second.id });
    await s.cara.call("channel.leave", { channel });
    await s.ben.call("channel.remove_member", { channel, user: "ben" });
    expect((await s.ada.call("channel.show", { channel })).member_count).toBe(0);
  });
});

test("the general channel is never closed or left, whatever it is called", async () => {
  await using s = await start();
  await s.ben.call("channel.update", { channel: "general", name: "lobby" });
  await s.ben.call("channel.create", { name: "general" }); // that name says nothing
  const got = await s.ben.hears(async () => {
    expect(await s.ben.fails("channel.archive", { channel: "lobby" })).toMatchObject({ status: 403 });
    expect(await s.ada.fails("channel.archive", { channel: "lobby" })).toMatchObject({ status: 409, code: "conflict", message: "Everyone starts in #lobby. It stays open." });
    for (const who of [s.ada, s.ben]) {
      expect(await who.fails("channel.leave", { channel: "lobby" })).toMatchObject({ status: 409, message: "Everyone starts in #lobby. Nobody can leave it." });
      expect(await who.fails("channel.remove_member", { channel: 1, user: who.id })).toMatchObject({ status: 409 });
    }
    expect((await s.ada.fails("channel.remove_member", { channel: 1, user: "ben" })).status).toBe(409);
  });
  expect(got).toEqual([]);
  expect((await s.ada.call("channel.show", { channel: 1 })).member_count).toBe(3);
  await s.ben.call("channel.archive", { channel: "general" });
});

describe("coming and going", () => {
  test("channel.join: the others hear that he came, and he hears of his place", async () => {
    await using s = await start();
    const plans = await s.ada.call("channel.create", { name: "plans" }), first = await say(s.ada, "plans");
    let mine: any;
    const [hers, his, other] = await heard(s.server, [s.ada, s.ben, s.cara], async () => { mine = await s.ben.call("channel.join", { channel: "#plans" }); });
    // The past is not unread.
    expect(mine).toEqual({ ...plans, member_count: 2, last_message_id: first.id, last_message_at: NOW, me: { ...plans.me!, last_read_id: first.id, counted_to: first.id } });
    const joined = { type: "member.joined", data: { channel: without(mine), user_id: s.ben.id, by_id: s.ben.id } };
    expect(his as unknown).toEqual([joined, { type: "read.updated", data: { membership: mine.me } }]);
    expect(hers as unknown).toEqual([joined]);
    expect(other).toEqual([]);
    s.server.clock.advance(60_000);
    const again = await s.ben.hears(async () => { expect(await s.ben.call("channel.join", { channel: "plans" })).toEqual(mine); });
    expect(again).toEqual([]);
    expect((await s.ben.call("channel.members", { channel: "plans" })).items[1]!.joined_at).toBe(NOW);
  });
  test("channel.leave: a place is forgotten, and who left hears it too, live and afterwards", async () => {
    await using s = await start();
    const plans = await s.ada.call("channel.create", { name: "plans" });
    const first = await s.ben.call("channel.join", { channel: "plans" });
    await s.ben.call("channel.set_notify", { channel: "plans", notify: "none" });
    await say(s.ada, "plans");
    const ears = s.ben.listen();
    await ears.ready();
    const [hers, his, other] = await heard(s.server, [s.ada, s.ben, s.cara], async () => { for (let i = 0; i < 2; i++) expect(await s.ben.call("channel.leave", { channel: "plans" })).toEqual({}); });
    const left = { type: "member.left", data: { channel: { ...without(plans), last_message_id: 1, last_message_at: NOW }, user_id: s.ben.id, by_id: s.ben.id } };
    expect([hers, his, other] as unknown).toEqual([[left], [left], []]);
    expect((await ears.until((frame) => frame.type === "member.left")).data).toEqual(left.data);
    expect(await s.ben.call("channel.show", { channel: "plans" })).not.toHaveProperty("me");
    expect((await s.ben.call("channel.join", { channel: "plans" })).me).toEqual({ ...first.me!, last_read_id: 1, counted_to: 1 });
  });
  test("a private channel is gone for who left it, and for everyone when the last one leaves", async () => {
    await using s = await start();
    const money = await s.ben.call("channel.create", { name: "money", kind: "private" });
    await say(s.ben, "money", "Secret figures");
    await s.ben.call("channel.add_member", { channel: "money", user: "cara" });
    expect((await s.cara.call("message.list", { channel: "money" })).count).toBe(1); // all of its past
    await s.ben.call("channel.leave", { channel: "money" });
    expect((await s.ben.fails("channel.show", { channel: money.id })).code).toBe("not_found");
    expect((await s.ben.call("search.messages", { query: "secret" })).count).toBe(0);
    await s.cara.call("channel.leave", { channel: money.id });
    for (const who of [s.ada, s.ben, s.cara]) expect((await who.fails("channel.join", { channel: money.id })).code).toBe("not_found");
    expect((await s.ada.fails("channel.create", { name: "money" })).code).toBe("conflict");
  });
  test("channel.add_member: by whoever is in it", async () => {
    await using s = await start();
    const bot = s.server.bot("bot", s.ada);
    await s.ben.call("channel.create", { name: "money", kind: "private" });
    const [his, hers, others] = await heard(s.server, [s.ben, s.cara, s.ada], async () => {
      for (let i = 0; i < 2; i++) expect(await s.ben.call("channel.add_member", { channel: "money", user: "@Cara" })).toEqual({ user_id: s.cara.id, joined_at: NOW });
    });
    expect([types(his!), types(hers!), others]).toEqual([["member.joined"], ["member.joined", "read.updated"], []]);
    expect(hers![0]!.data).toMatchObject({ user_id: s.cara.id, by_id: s.ben.id, channel: { name: "money", member_count: 2 } });
    expect((await s.cara.call("channel.add_member", { channel: "money", user: bot.id })).user_id).toBe(bot.id);
    expect(await s.ben.fails("channel.add_member", { channel: "money", user: "zoe" })).toMatchObject({ status: 404, message: "That person doesn’t exist." });

    await s.ben.call("channel.create", { name: "plans" });
    expect(await s.ada.fails("channel.add_member", { channel: "plans", user: "cara" })).toMatchObject({ status: 403, message: "Join #plans first." });
    const dm = await s.ben.call("dm.open", { users: ["cara"] });
    expect(await s.ben.fails("channel.add_member", { channel: dm.id, user: "ada" })).toMatchObject({ status: 400, message: "This is a direct message." });
    await s.ada.call("user.deactivate", { user: "cara" });
    expect(await s.ben.fails("channel.add_member", { channel: "plans", user: "cara" })).toMatchObject({ status: 409, code: "conflict", message: "Cara is deactivated." });
  });
  test("channel.remove_member: by an admin or who made it, and yourself", async () => {
    await using s = await start();
    await s.ben.call("channel.create", { name: "plans" });
    for (const who of [s.ada, s.cara]) await who.call("channel.join", { channel: "plans" });
    expect(await s.cara.fails("channel.remove_member", { channel: "plans", user: "ada" })).toMatchObject({ status: 403, message: "Only an admin can do this, or the person who made #plans." });
    const [his, hers] = await heard(s.server, [s.ben, s.cara], async () => { for (let i = 0; i < 2; i++) expect(await s.ben.call("channel.remove_member", { channel: "plans", user: "cara" })).toEqual({}); });
    expect([types(his!), types(hers!)]).toEqual([["member.left"], ["member.left"]]);
    expect(hers![0]!.data).toMatchObject({ user_id: s.cara.id, by_id: s.ben.id, channel: { member_count: 2 } });
    await s.cara.call("channel.join", { channel: "plans" });
    await s.cara.call("channel.remove_member", { channel: "plans", user: "cara" });
    await s.ada.call("channel.remove_member", { channel: "plans", user: "ben" });
    await s.ada.call("channel.leave", { channel: "plans" });
    await s.ada.call("channel.remove_member", { channel: "plans", user: "ben" }); // an admin who is not in it, and somebody who is not either
    expect((await s.ada.call("channel.members", { channel: "plans" })).count).toBe(0);
    expect((await s.ada.fails("channel.remove_member", { channel: "plans", user: 999 })).status).toBe(404);
  });
  test("a direct message has no name, topic or end", async () => {
    await using s = await start();
    const { id: channel } = await s.ben.call("dm.open", { users: ["cara"] });
    for (const [op, more] of [["channel.archive"], ["channel.leave"], ["channel.remove_member", { user: "cara" }], ["channel.update", { topic: "x" }]] as [Op, object?][]) {
      expect(await s.ben.fails(op, { channel, ...more })).toMatchObject({ status: 400, code: "invalid", message: "This is a direct message." });
      expect((await s.ada.fails(op, { channel, ...more })).code).toBe("not_found");
    }
  });
});

test("channel.members: by user id, without the deactivated, in pages", async () => {
  await using s = await start();
  const dan = s.server.person("dan"), bot = s.server.bot("bot", s.ada);
  await s.ada.call("user.deactivate", { user: "ben" });
  const all = { items: [s.ada, s.cara, dan].map(({ id }) => ({ user_id: id, joined_at: NOW })), count: 3, limit: 200, truncated: false, next_cursor: null };
  expect(await bot.call("channel.members", { channel: "general" })).toEqual(all);
  expect((await bot.call("channel.show", { channel: "general" })).member_count).toBe(3);
  const first = await s.ada.call("channel.members", { channel: "general", limit: 2 });
  expect([first.items, first.truncated]).toEqual([all.items.slice(0, 2), true]);
  expect(await s.ada.call("channel.members", { channel: "general", limit: 2, cursor: first.next_cursor })).toEqual({ ...all, items: all.items.slice(2), count: 1, limit: 2 });
  for (const [input, field] of [[{ limit: 0 }, "limit"], [{ cursor: "x" }, "cursor"]]) expect(await s.ada.fails("channel.members", { channel: 999, ...(input as object) })).toMatchObject({ status: 400, field });
  expect((await s.ada.call("channel.members", { channel: 1, limit: 1001 })).limit).toBe(1000);
});

describe("what is unread", () => {
  test("messages of others after my mark: no replies, no deleted ones, none of my own", async () => {
    await using s = await start();
    const one = await say(s.ada, "general"), two = await say(s.ada, "general"), three = await say(s.ben, "general");
    expect([await counts(s.ben, 1), await counts(s.ada, 1), await counts(s.cara, 1)]).toEqual([[2, 0, []], [1, 0, []], [3, 0, []]]);
    await say(s.ada, "general", "A reply", { thread: one.id });
    expect(await counts(s.ben, 1)).toEqual([2, 0, []]);
    await s.ada.call("message.delete", { message_id: two.id });
    expect(await counts(s.ben, 1)).toEqual([1, 0, []]);
    expect(await placeOf(s.ben, 1)).toMatchObject({ last_read_id: 0, counted_to: 4 }); // the newest is the reply
    expect((await s.ben.call("client.boot")).channels[0]).toMatchObject({ last_message_id: 4, me: { counted_to: 4, unread_count: 1 } });
    const place = await s.ben.call("channel.mark_read", { channel: "general", message_id: three.id });
    expect(place).toEqual({ channel_id: 1, last_read_id: three.id, notify: null, unread_count: 0, mention_count: 0, unread_thread_ids: [], counted_to: 4 });
  });
  test("messages for me: named, @channel, in the thread; and the roots of those threads", async () => {
    await using s = await start();
    const root = await say(s.ada, "general", "Root"), other = await say(s.ben, "general", "Ben’s own");
    await say(s.cara, "general", "@ben look");
    await say(s.cara, "general", "@channel all");
    await say(s.cara, "general", "@ben here", { thread: root.id });
    await say(s.ada, "general", "And more", { thread: root.id }); // Ben is named in it, so it is for him
    await say(s.cara, "general", "To Ben", { thread: other.id });
    expect(await counts(s.ben, 1)).toEqual([3, 5, [root.id, other.id]]);
    expect(await counts(s.ada, 1)).toEqual([3, 2, [root.id]]);
    // A level changes who is notified, not what is counted.
    await s.ben.call("channel.set_notify", { channel: 1, notify: "none" });
    expect(await counts(s.ben, 1)).toEqual([3, 5, [root.id, other.id]]);
    await s.ben.call("channel.mark_read", { channel: 1, message_id: 5 }); // up to the reply that names him
    expect(await counts(s.ben, 1)).toEqual([0, 2, [root.id, other.id]]);
    await s.ben.call("channel.mark_read", { channel: 1 });
    expect(await counts(s.ben, 1)).toEqual([0, 0, []]);
  });
  test("an edit or a delete takes the count with it", async () => {
    await using s = await start();
    const named = await say(s.ada, "general", "@ben look"), reply = await say(s.ada, "general", "@ben there", { thread: named.id });
    expect(await counts(s.ben, 1)).toEqual([1, 2, [named.id]]);
    await s.ada.call("message.edit", { message_id: reply.id, text: "there" });
    await s.ada.call("message.edit", { message_id: named.id, text: "look" });
    expect(await counts(s.ben, 1)).toEqual([1, 1, [named.id]]); // it was written while the root still named him
    await s.ada.call("message.edit", { message_id: reply.id, text: "over there" });
    expect(await counts(s.ben, 1)).toEqual([1, 0, []]);
    await s.ada.call("message.edit", { message_id: named.id, text: "look @ben" });
    await s.ada.call("message.delete", { message_id: named.id });
    expect(await counts(s.ben, 1)).toEqual([0, 0, []]);
  });
  test("both stop at 100", async () => {
    await using s = await start();
    s.server.app.store.write((tx) => {
      const { db } = tx, add = db.query("INSERT INTO messages (channel_id, user_id, text, created_at) VALUES (1, ?, 'x', 1)"), name = db.query("INSERT INTO mentions VALUES (?, 1, ?, 'user')");
      for (let i = 1; i <= 99; i++) { add.run(s.ada.id); name.run(s.ben.id, i); }
    });
    expect(await counts(s.ben, 1)).toEqual([99, 99, []]);
    for (const [id, most] of [[100, 100], [101, 100]] as const) {
      expect((await say(s.ada, 1, "@ben")).id).toBe(id);
      expect([await counts(s.ben, 1), (await placeOf(s.ben, 1)).counted_to]).toEqual([[most, most, []], id]);
    }
    expect((await s.ben.call("channel.mark_read", { channel: 1, message_id: 1 })).unread_count).toBe(100);
    expect((await s.ben.call("channel.mark_read", { channel: 1, message_id: 2 })).unread_count).toBe(99);
  });
  test("a direct message is for everyone in it", async () => {
    await using s = await start();
    const { id } = await s.ada.call("dm.open", { users: ["ben", "cara"] });
    await say(s.ada, id, "Hello @channel @ben");
    expect([await counts(s.ada, id), await counts(s.ben, id), await counts(s.cara, id)]).toEqual([[0, 0, []], [1, 1, []], [1, 1, []]]);
  });
});

describe("channel.mark_read", () => {
  test("only moves forward, and tells only me", async () => {
    await using s = await start();
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) ids.push((await say(s.ada, "general")).id);
    const [his, hers] = await heard(s.server, [s.ben, s.ada], async () => {
      expect(await s.ben.call("channel.mark_read", { channel: 1, message_id: ids[1] })).toMatchObject({ last_read_id: ids[1], unread_count: 1, counted_to: ids[2] });
      for (const message_id of [ids[0], ids[1]]) expect(await s.ben.call("channel.mark_read", { channel: 1, message_id })).toMatchObject({ last_read_id: ids[1] });
    });
    expect(his as unknown).toEqual([{ type: "read.updated", data: { membership: await placeOf(s.ben, 1) } }]);
    expect(hers).toEqual([]);
    expect(await s.ben.call("channel.mark_read", { channel: 1 })).toMatchObject({ last_read_id: ids[2], unread_count: 0 });
  });
  test("takes a reply and a deleted message, and none of another channel", async () => {
    await using s = await start();
    await s.ada.call("channel.create", { name: "plans" });
    const one = await say(s.ada, 1), reply = await say(s.ada, 1, "Re", { thread: one.id }), gone = await say(s.ada, 1), other = await say(s.ada, "plans");
    await s.ada.call("message.delete", { message_id: gone.id });
    expect((await s.ben.call("channel.mark_read", { channel: 1, message_id: reply.id })).last_read_id).toBe(reply.id);
    expect((await s.ben.call("channel.mark_read", { channel: 1, message_id: gone.id })).last_read_id).toBe(gone.id);
    for (const message_id of [other.id, 999, 0, -5]) expect(await s.ben.fails("channel.mark_read", { channel: 1, message_id })).toMatchObject({ status: 400, code: "invalid", field: "message_id" });
    expect(await s.ben.fails("channel.mark_read", { channel: "plans" })).toMatchObject({ status: 403, message: "Join #plans first." });
    const empty = await s.ben.call("channel.create", { name: "empty" });
    expect(await s.ben.call("channel.mark_read", { channel: "empty" })).toEqual(empty.me!);
  });
});

test("channel.set_notify: my level here, or none of my own", async () => {
  await using s = await start();
  const [his, hers] = await heard(s.server, [s.ben, s.ada], async () => {
    for (let i = 0; i < 2; i++) expect((await s.ben.call("channel.set_notify", { channel: "general", notify: "none" })).notify).toBe("none");
    for (let i = 0; i < 2; i++) expect((await s.ben.call("channel.set_notify", { channel: "general" })).notify).toBeNull();
  });
  const place = await placeOf(s.ben, 1), told = (notify: string | null) => ({ type: "notify.updated", data: { notify: "mentions", membership: { ...place, notify } } });
  expect(his as unknown).toEqual([told("none"), told(null)]);
  expect(hers).toEqual([]);
  expect((await s.ben.fails("channel.set_notify", { channel: 1, notify: "loud" })).code).toBe("invalid");
  await s.ada.call("channel.create", { name: "plans" });
  expect((await s.ben.fails("channel.set_notify", { channel: "plans", notify: "all" })).status).toBe(403);
});

describe("dm.open", () => {
  test("the same people always give the same one, and only they hear of it", async () => {
    await using s = await start();
    let made: any;
    const [his, hers, other] = await heard(s.server, [s.ben, s.cara, s.ada], async () => { made = await s.ben.call("dm.open", { users: ["@Cara"] }); });
    const me = { channel_id: 2, last_read_id: 0, notify: null, unread_count: 0, mention_count: 0, unread_thread_ids: [], counted_to: 0 };
    expect(made).toEqual({
      id: 2, kind: "dm", name: null, topic: "", created_by: s.ben.id, created_at: NOW, archived_at: null, member_count: 2, member_ids: [s.ben.id, s.cara.id], last_message_id: null, last_message_at: null, me,
    });
    const both = [{ type: "channel.created", data: { channel: without(made) } }, { type: "read.updated", data: { membership: me } }];
    expect([his, hers, other] as unknown).toEqual([both, both, []]);
    const again = await s.cara.hears(async () => {
      for (const users of [["ben"], [s.ben.id, "ben", String(s.ben.id)], ["cara", "ben"]]) expect(await s.cara.call("dm.open", { users })).toEqual({ ...made, me });
    });
    expect(again).toEqual([]);
    expect((await s.ada.fails("channel.show", { channel: made.id })).code).toBe("not_found");
  });
  test("two at once get one", async () => {
    await using s = await start();
    const all = await Promise.all([s.ben.call("dm.open", { users: ["cara"] }), s.cara.call("dm.open", { users: ["ben"] })]);
    expect(all[0].id).toBe(all[1].id);
  });
  test("1 to 8 people, you included, and alone is fine", async () => {
    await using s = await start();
    for (let i = 0; i < 6; i++) s.server.person(`p${i}`);
    const everyone = [s.ada, s.ben, s.cara].map(({ id }) => id).concat([4, 5, 6, 7, 8]);
    expect((await s.ben.call("dm.open", { users: ["ben"] })).member_ids).toEqual([s.ben.id]);
    expect((await s.ben.call("dm.open", { users: everyone })).member_ids).toEqual(everyone);
    expect((await s.ben.call("dm.open", { users: everyone.filter((id) => id !== s.ben.id).reverse() })).member_ids).toEqual(everyone); // sorted as numbers, and the same one
    for (const users of [[], [...everyone, 9], [...everyone, 8], [1, 3, 4, 5, 6, 7, 8, 9]]) expect(await s.ben.fails("dm.open", { users })).toMatchObject({ status: 400, code: "invalid", field: "users" });
    for (const input of [{}, { users: "ben" }, { users: [null] }, { users: [[1]] }]) expect(await s.ben.fails("dm.open", input)).toMatchObject({ status: 400, code: "invalid", field: null });
    expect(await s.ben.fails("dm.open", { users: ["ada", "zoe"] })).toMatchObject({ status: 404 });
  });
  test("no new one with somebody who is deactivated, and an old one goes on", async () => {
    await using s = await start();
    const old = await s.ben.call("dm.open", { users: ["cara"] });
    await s.ada.call("user.deactivate", { user: "cara" });
    expect(await s.ben.call("dm.open", { users: ["cara"] })).toEqual({ ...old, member_count: 1 });
    expect(await s.ben.fails("dm.open", { users: ["cara", "ada"] })).toMatchObject({ status: 409, code: "conflict", message: "Cara is deactivated." });
    expect((await say(s.ben, old.id, "Hello?")).notifies).toEqual([]);
  });
});

test("typing.start: the others in the channel see it, and nothing is stored", async () => {
  await using s = await start();
  const bot = s.server.bot("bot", s.ada);
  await s.ben.call("channel.create", { name: "plans" });
  await s.cara.call("channel.join", { channel: "plans" });
  const [his, hers, other] = [s.ben, s.cara, s.ada].map((who) => who.listen());
  await Promise.all([his!.ready(), hers!.ready(), other!.ready()]);
  expect(await s.ben.hears(async () => { expect(await s.ben.call("typing.start", { channel: "#plans" })).toEqual({}); })).toEqual([]);
  expect(await hers!.until((frame) => frame.type === "typing")).toEqual({ type: "typing", at: NOW, data: { channel_id: 2, user_id: s.ben.id } });
  // What comes after it has come, and it has not.
  await s.ada.call("channel.create", { name: "after" });
  for (const ears of [his!, other!]) { await ears.until((frame) => frame.type === "channel.created"); expect(types(ears.frames)).not.toContain("typing"); }
  for (const who of [s.ada, bot]) expect(await who.fails("typing.start", { channel: "plans" })).toMatchObject({ status: 403, message: "Join #plans first." });
});
