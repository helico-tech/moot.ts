/** Messages, threads, mentions, reactions, and what lingers of them. contract.md, sections 4 and 6. */
import { describe, expect, test } from "bun:test";
import type { Message } from "../src/api/types";
import { type Client, heard, NOW, TestServer, types } from "./server";

const start = async () => {
  const server = await TestServer.start(), ada = server.person("ada"), ben = server.person("ben"), cara = server.person("cara");
  return { server, ada, ben, cara, [Symbol.asyncDispose]: () => server.stop() };
};
type Team = Awaited<ReturnType<typeof start>>;
const say = (who: Client, text: string, more: object = {}) => who.call("message.send", { channel: "general", text, ...more });
const show = (who: Client, message_id: number) => who.call("message.show", { message_id });
const file = async (who: Client, name = "a.txt", bytes = name) => (await (await who.upload(name, bytes)).json()) as { id: number };
const GONE = { status: 404, code: "not_found", message: "That message is gone.", field: null } as const;
/** Everything that the database keeps in tables, as text. */
const kept = ({ server }: Team) => server.app.store.read((tx) => JSON.stringify([
  tx.all("SELECT * FROM events"), tx.all("SELECT * FROM messages"), tx.all("SELECT * FROM files"), tx.all("SELECT * FROM mentions"), tx.all("SELECT * FROM reactions"), tx.all("SELECT * FROM messages_fts WHERE text <> ''"),
]));

test("a message is sent, heard and read back", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), ears = ben.listen();
  await ears.ready();
  const sent = await ada.call("message.send", { channel: "general", text: "Hi @ben" });
  expect(sent.mentions).toEqual([ben.id]);
  const heard = await ears.until((frame) => frame.type === "message.created");
  expect(heard.data.message).toEqual(sent);
  expect((await ben.call("message.list", { channel: "general" })).items).toEqual([sent]);
  expect((await ben.fails("message.send", { channel: "nowhere", text: "x" })).code).toBe("not_found");
});

describe("message.send", () => {
  test("the whole of it, cleaned, and only for who is in the channel", async () => {
    await using s = await start();
    await s.ada.call("channel.create", { name: "plans" });
    let sent: any;
    const [hers, his] = await heard(s.server, [s.ada, s.ben], async () => { sent = await say(s.ada, "\n\n  Hello **Ben**,\r\n\tthe <b>rack</b>\x07 is in. \n ", { nonce: "a 1!" }); });
    expect(sent).toEqual({
      id: 1, channel_id: 1, user_id: s.ada.id, text: "  Hello **Ben**,\n\tthe <b>rack</b> is in.", thread_id: null, nonce: "a 1!", created_at: NOW, edited_at: null, deleted_at: null,
      reply_count: 0, last_reply_at: null, reply_user_ids: [], files: [], reactions: [], mentions: [], notifies: [],
    });
    const created = [{ type: "message.created", data: { message: sent, thread: null } }];
    expect([hers, his] as unknown).toEqual([created, created]);
    // One in a channel that he is not in: he can read it, and hears nothing.
    const [other] = await heard(s.server, [s.ben], async () => { sent = await say(s.ada, "Next week", { channel: "plans" }); });
    expect(other).toEqual([]);
    expect(await show(s.ben, sent.id)).toEqual(sent);
    expect(await s.ben.fails("message.send", { channel: "plans", text: "x" })).toMatchObject({ status: 403, code: "forbidden", message: "Join #plans first." });
  });
  test("each limit, at it and one past it", async () => {
    await using s = await start();
    const got = await s.ada.hears(async () => {
      const nonce = "Use 1 to 64 letters, numbers and signs.", long = "Use at most 8000 characters.", none = "Write something first.";
      for (const [field, value, message] of [["text", null, none], ["text", " \r\n\t\0 ", none], ["text", "é".repeat(8001), long], ["nonce", "", nonce], ["nonce", "a".repeat(65), nonce], ["nonce", "é", nonce], ["nonce", "a\n", nonce]]) {
        expect(await s.ada.fails("message.send", { channel: "general", text: "Hello", [field!]: value })).toMatchObject({ status: 400, code: "invalid", message, field });
      }
      for (const more of [{ text: 5 }, { nonce: 5 }, { files: 5 }, { files: ["1"] }, { thread: "1" }, { reply: 1 }]) expect(await s.ada.fails("message.send", { channel: "general", text: "Hello", ...more })).toMatchObject({ status: 400, code: "invalid", field: null });
      expect(await s.ada.fails("message.send", { channel: "general", text: "x", files: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] })).toMatchObject({ status: 400, code: "invalid", field: "files" });
      expect(await s.ada.fails("message.send", { channel: "general", text: "x", files: [1] })).toMatchObject({ status: 404, field: "files" });
    });
    expect(got).toEqual([]);
    // White space around it does not count, and a sign is one character however many bytes it takes.
    expect((await say(s.ada, `\n${"🚲".repeat(8000)} \n`, { nonce: "~".repeat(64) })).text).toBe("🚲".repeat(8000));
    expect((await say(s.ada, "half \ud83d of one")).text).toBe("half \ufffd of one");
  });
  test("the same nonce sends once, also when nobody can write there any more", async () => {
    await using s = await start();
    await s.ada.call("channel.create", { name: "plans" });
    const input = { channel: "plans", text: "Hello", nonce: "7f3a" }, first = await s.ada.call("message.send", input);
    const got = await s.ada.hears(async () => {
      expect(await s.ada.call("message.send", input)).toEqual(first);
      expect(await s.server.token(s.ada, s.ada).call("message.send", { ...input, channel: "general", text: "Bye" })).toEqual(first);
    });
    expect(got).toEqual([]);
    const both = await Promise.all([1, 2, 3].map(() => say(s.ada, "At once", { nonce: "at once" })));
    expect(new Set(both.map(({ id }) => id)).size).toBe(1);
    // As it is now.
    const edited = await s.ada.call("message.edit", { message_id: first.id, text: "Hello all" });
    await s.ada.call("channel.archive", { channel: "plans" });
    expect(await s.ada.call("message.send", input)).toEqual(edited);
    await s.ada.call("message.delete", { message_id: first.id });
    expect(await s.ada.call("message.send", input)).toMatchObject({ id: first.id, text: "", deleted_at: NOW });
    await s.ada.call("channel.leave", { channel: "plans" });
    expect((await s.ada.call("message.send", input)).id).toBe(first.id);
    // It is hers. The same one by Ben is another message.
    expect((await say(s.ben, "Mine", { nonce: "7f3a" })).id).toBe(3);
  });
  test("files go with it, in the order of upload, and only loose ones of your own", async () => {
    await using s = await start();
    const ids: number[] = [];
    for (let i = 0; i < 11; i++) ids.push((await file(s.ada, `${i}.txt`)).id);
    const sent = await say(s.ada, "", { files: [...ids.slice(0, 10).reverse(), ids[0]] });
    expect([sent.text, sent.files.map(({ id }) => id), sent.files.every(({ message_id }) => message_id === sent.id)]).toEqual(["", ids.slice(0, 10), true]);
    expect((await s.ben.call("message.list", { channel: 1 })).items).toEqual([sent]);
    const his = await file(s.ben);
    for (const id of [ids[0], his.id, 999]) expect(await s.ada.fails("message.send", { channel: 1, text: "x", files: [ids[10], id] })).toMatchObject({ status: 404, code: "not_found", field: "files" });
    expect((await s.ada.call("file.show", { file_id: ids[10]! })).message_id).toBeNull(); // all of it, or nothing
    const picture = (await (await s.ada.upload("me.png", Buffer.from("89504e470d0a1a0a", "hex"))).json()) as { id: number };
    await s.ada.call("user.update", { avatar: picture.id });
    expect((await s.ada.fails("message.send", { channel: 1, files: [picture.id] })).status).toBe(404);
  });
});

describe("message.list", () => {
  /** Messages 1 to 9 in turns: the odd ones in `general`, the even ones in `plans`. */
  const nine = async (s: Team) => {
    await s.ada.call("channel.create", { name: "plans" });
    for (let id = 1; id <= 9; id++) expect((await say(s.ada, `Message ${id}`, { channel: id % 2 ? "general" : "plans" })).id).toBe(id);
  };
  const page = async (who: Client, input: object) => {
    const { items, count, truncated, has_older, has_newer } = await who.call("message.list", { channel: "general", ...input });
    expect([count, truncated]).toEqual([items.length, has_older || has_newer]);
    return [items.map(({ id }) => id), has_older, has_newer];
  };
  test("before, after and around a place", async () => {
    await using s = await start();
    await nine(s);
    const all = [1, 3, 5, 7, 9];
    for (const [input, ids, older, newer] of [
      [{}, all, false, false], [{ limit: 5 }, all, false, false], [{ limit: 2 }, [7, 9], true, false], [{ limit: 1 }, [9], true, false],
      [{ before: 7 }, [1, 3, 5], false, true], [{ before: 7, limit: 2 }, [3, 5], true, true], [{ before: 1 }, [], false, true], [{ before: 100, limit: 1 }, [9], true, false],
      [{ after: 3 }, [5, 7, 9], true, false], [{ after: 3, limit: 2 }, [5, 7], true, true], [{ after: 9 }, [], true, false], [{ after: 0, limit: 1 }, [1], false, true],
      // The newer half is the smaller one.
      [{ around: 5, limit: 3 }, [3, 5, 7], true, true], [{ around: 5, limit: 2 }, [5, 7], true, true], [{ around: 5, limit: 1 }, [5], true, true],
      // One in the other channel, and none at all.
      [{ around: 4, limit: 2 }, [3, 5], true, true], [{ around: 99, limit: 4 }, [7, 9], true, false], [{ around: 0, limit: 4 }, [1, 3], false, true], [{ around: 0, limit: 1 }, [], false, true],
      [{ before: Number.MIN_SAFE_INTEGER }, [], false, true], [{ after: Number.MAX_SAFE_INTEGER }, [], true, false],
    ] as const) expect([input, await page(s.ben, input)]).toEqual([input, [[...ids], older, newer]]);
    expect(await page(s.ben, { channel: "plans", limit: 3 })).toEqual([[4, 6, 8], true, false]); // he only looks
    await s.ada.call("channel.create", { name: "empty" });
    expect(await page(s.ada, { channel: "empty" })).toEqual([[], false, false]);
  });
  test("as many as you ask for, and 200 at most", async () => {
    await using s = await start();
    s.server.app.store.write((tx) => { for (let i = 0; i < 201; i++) tx.run("INSERT INTO messages (channel_id, user_id, text, created_at) VALUES (1, 1, 'x', 1)"); });
    for (const [limit, used] of [[undefined, 50], [null, 50], [200, 200], [201, 200], [4_000_000_000, 200]]) {
      const page = await s.ada.call("message.list", { channel: 1, limit });
      expect([page.limit, page.count, page.has_older, page.items.at(-1)!.id]).toEqual([used!, used!, true, 201]);
    }
    for (const two of [{ before: 1, after: 1 }, { before: 1, around: 1 }, { after: 1, around: 1 }]) expect(await s.ada.fails("message.list", { channel: 1, ...two })).toMatchObject({ status: 400, message: "Use one of before, after and around." });
    expect(await s.ada.fails("message.list", { channel: 1, limit: 0 })).toMatchObject({ status: 400, field: "limit" });
    for (const input of [{ before: "x" }, { limit: -1 }, { after: 1.5 }]) expect((await s.ada.fails("message.list", { channel: 1, ...input })).code).toBe("invalid");
  });
  test("a thread has its replies, with the root apart", async () => {
    await using s = await start();
    const root = await say(s.ada, "Root"), ids: number[] = [];
    await say(s.ada, "Beside it");
    for (let i = 0; i < 5; i++) ids.push((await say(s.ben, `Reply ${i}`, { thread: root.id })).id);
    const thread = root.id, now = await show(s.ada, root.id);
    expect(await page(s.cara, {})).toEqual([[1, 2], false, false]);
    expect((await s.cara.call("message.list", { channel: 1 })).root).toBeNull();
    for (const of of [thread, ids[2]]) expect((await s.cara.call("message.list", { channel: 1, thread: of })).root).toEqual(now); // a reply leads to its root
    expect(await page(s.cara, { thread })).toEqual([ids, false, false]);
    expect(await page(s.cara, { thread, limit: 2 })).toEqual([ids.slice(3), true, false]);
    expect(await page(s.cara, { thread, around: ids[2], limit: 2 })).toEqual([ids.slice(2, 4), true, true]);
    expect(await page(s.cara, { thread, after: thread, limit: 2 })).toEqual([ids.slice(0, 2), false, true]);
    await s.ben.call("message.delete", { message_id: ids[4]! });
    expect(await page(s.cara, { thread, limit: 2 })).toEqual([ids.slice(2, 4), true, false]);
    const lonely = await s.cara.call("message.list", { channel: 1, thread: 2 });
    expect([lonely.items, lonely.root!.id]).toEqual([[], 2]);

    await s.ada.call("channel.create", { name: "plans" });
    for (const input of [{ channel: "plans", thread }, { channel: 1, thread: 999 }]) expect(await s.cara.fails("message.list", input)).toMatchObject(GONE);
  });
});

test("message.show: a public one for everyone, a private one for its people, and no word more", async () => {
  await using s = await start();
  await s.ben.call("channel.create", { name: "plans" });
  await s.ben.call("channel.create", { name: "secret", kind: "private" });
  const open = await say(s.ben, "x", { channel: "plans" }), hidden = await say(s.ben, "x", { channel: "secret" }), bot = s.server.bot("bot", s.ada);
  for (const who of [s.ada, s.cara, bot]) {
    expect(await show(who, open.id)).toEqual(open);
    for (const message_id of [hidden.id, 999, 0, -1]) {
      for (const [op, more] of [["message.show"], ["message.delete"], ["message.edit", { text: "x" }], ["message.react", { emoji: "🎉" }], ["message.unreact", { emoji: "🎉" }]] as const) expect(await who.fails(op, { message_id, ...more })).toEqual({ ...GONE, retry_after: null });
    }
  }
  for (const input of [{}, { message_id: "1" }, { message_id: 1, channel: "general" }]) expect((await s.ada.fails("message.show", input)).code).toBe("invalid");
});

describe("threads", () => {
  test("a reply counts on its root, and its event says what the root is now", async () => {
    await using s = await start();
    const dan = s.server.person("dan"), root = await say(s.ada, "Root");
    s.server.clock.advance(1000);
    const replies: Message[] = [];
    const [his] = await heard(s.server, [s.ben], async () => { for (const who of [s.ada, s.ben, s.cara, dan, s.ben]) replies.push(await say(who, "Re", { thread: replies[0]?.id ?? root.id })); });
    expect(replies.map(({ thread_id, reply_count }) => [thread_id, reply_count])).toEqual(replies.map(() => [root.id, 0]));
    const state = { id: root.id, reply_count: 5, last_reply_at: NOW + 1000, reply_user_ids: [s.ben.id, dan.id, s.cara.id] }; // the latest first, 3 at most
    expect(types(his!)).toEqual(Array(5).fill("message.created"));
    expect(his!.map(({ data }) => data.thread.reply_count)).toEqual([1, 2, 3, 4, 5]);
    expect(his![4]!.data).toEqual({ message: replies[4], thread: state });
    expect(await show(s.ben, root.id)).toMatchObject(state);

    // One goes: it is counted again from what is left.
    const [her] = await heard(s.server, [s.cara], () => s.ben.call("message.delete", { message_id: replies[4]!.id }));
    expect(her!.at(-1)).toEqual({ type: "message.deleted", data: { message: { ...replies[4], text: "", deleted_at: NOW + 1000, notifies: [] }, thread: { ...state, reply_count: 4, reply_user_ids: [dan.id, s.cara.id, s.ben.id] } } } as never);
  });
  test("a deleted root shows for as long as it has replies", async () => {
    await using s = await start();
    const root = await say(s.ada, "Root", { files: [(await file(s.ada)).id] }), one = await say(s.ben, "One", { thread: root.id });
    await s.ada.call("message.react", { message_id: root.id, emoji: "🎉" });
    await s.ada.call("message.delete", { message_id: root.id });
    const left = await show(s.cara, root.id);
    expect(left).toEqual({ ...root, text: "", deleted_at: NOW, files: [], reply_count: 1, last_reply_at: NOW, reply_user_ids: [s.ben.id] });
    expect((await s.cara.call("message.list", { channel: 1 })).items).toEqual([left]);
    const two = await say(s.cara, "Two", { thread: root.id }); // it goes on
    for (const [op, more] of [["message.edit", { text: "x" }], ["message.delete"], ["message.react", { emoji: "🎉" }], ["message.unreact", { emoji: "🎉" }]] as const) expect(await s.ada.fails(op, { message_id: root.id, ...more })).toMatchObject(GONE);
    for (const { id } of [one, two]) await s.ada.call("message.delete", { message_id: id });
    expect((await s.cara.call("message.list", { channel: 1 })).items).toEqual([]);
    expect(await s.cara.fails("message.show", { message_id: root.id })).toMatchObject(GONE);
    for (const thread of [root.id, one.id]) expect(await s.ada.fails("message.send", { channel: 1, text: "x", thread })).toMatchObject(GONE);
  });
  test("a thread is in its own channel", async () => {
    await using s = await start();
    await s.ada.call("channel.create", { name: "plans" });
    const root = await say(s.ada, "Root", { channel: "plans" });
    for (const thread of [root.id, 999]) expect(await s.ada.fails("message.send", { channel: 1, text: "x", thread })).toMatchObject(GONE);
  });
});

describe("message.edit", () => {
  test("its author changes the text, and everyone hears", async () => {
    await using s = await start();
    const sent = await say(s.ada, "Hello @ben", { files: [(await file(s.ada)).id] });
    s.server.clock.advance(5000);
    let edited: any;
    const [his] = await heard(s.server, [s.ben], async () => { edited = await s.ada.call("message.edit", { message_id: sent.id, text: " \n Hello @cara " }); });
    expect(edited).toEqual({ ...sent, text: " Hello @cara", edited_at: NOW + 5000, mentions: [s.cara.id], notifies: [s.cara.id] });
    expect(his as unknown).toEqual([{ type: "message.updated", data: { message: edited, thread: null } }]);
    s.server.clock.advance(5000);
    expect(await s.ada.hears(async () => { expect(await s.ada.call("message.edit", { message_id: sent.id, text: " Hello @cara\n" })).toEqual(edited); })).toEqual([]);
    expect((await s.ada.call("message.edit", { message_id: sent.id, text: "" })).text).toBe(""); // its file is left
  });
  test("nobody else, not into nothing, and not too long", async () => {
    await using s = await start();
    await s.ben.call("channel.create", { name: "plans" });
    const { id: message_id } = await say(s.ben, "Hello", { channel: "plans" });
    expect(await s.ada.fails("message.edit", { message_id, text: "x" })).toMatchObject({ status: 403, message: "Join #plans first." });
    await s.ada.call("channel.join", { channel: "plans" });
    expect(await s.ada.fails("message.edit", { message_id, text: "x" })).toMatchObject({ status: 403, message: "Only its author can edit a message." });
    expect(await s.ben.fails("message.edit", { message_id, text: " " })).toMatchObject({ status: 400, message: "Delete the message instead.", field: "text" });
    expect(await s.ben.fails("message.edit", { message_id, text: "x".repeat(8001) })).toMatchObject({ status: 400, field: "text" });
    expect((await s.ben.call("message.edit", { message_id, text: "x".repeat(8000) })).edited_at).toBe(NOW);
    await s.ben.call("channel.leave", { channel: "plans" });
    expect((await s.ben.fails("message.edit", { message_id, text: "y" })).status).toBe(403);
  });
  test("whoever is no longer named in a reply is no longer told of it", async () => {
    await using s = await start();
    const root = await say(s.ada, "Root"), reply = await say(s.ada, "Ask @ben", { thread: root.id });
    expect((await s.ada.call("message.edit", { message_id: reply.id, text: "Ask @cara" })).notifies).toEqual([s.cara.id]);
    expect((await s.ada.call("message.edit", { message_id: reply.id, text: "Never mind" })).notifies).toEqual([]);
  });
});

describe("message.delete", () => {
  test("its author or an admin, once", async () => {
    await using s = await start();
    const one = await say(s.ben, "One"), two = await say(s.ben, "Two");
    expect(await s.cara.fails("message.delete", { message_id: one.id })).toMatchObject({ status: 403, message: "Only its author or an admin can delete a message." });
    const [hers] = await heard(s.server, [s.cara], async () => {
      expect(await s.ben.call("message.delete", { message_id: one.id })).toEqual({});
      expect(await s.ada.call("message.delete", { message_id: two.id })).toEqual({});
    });
    expect(hers as unknown).toEqual([one, two].map((message) => ({ type: "message.deleted", data: { message: { ...message, text: "", deleted_at: NOW }, thread: null } })));
    for (const message_id of [one.id, two.id]) expect(await s.ben.fails("message.delete", { message_id })).toMatchObject(GONE);
    expect(await s.cara.call("message.list", { channel: 1 })).toMatchObject({ items: [], has_older: false });
  });
  test("an admin can in a public channel that they are not in", async () => {
    await using s = await start();
    await s.ben.call("channel.create", { name: "plans" });
    const { id: message_id } = await say(s.ben, "x", { channel: "plans" });
    expect(await s.ada.call("message.delete", { message_id })).toEqual({});
  });
  test("old text and names linger nowhere", async () => {
    await using s = await start();
    const { seq: since } = await s.ben.call("client.boot"), root = await say(s.ada, "Root");
    const secret = await say(s.ada, "zebra one", { files: [(await file(s.ada, "giraffe.txt")).id], thread: root.id });
    await s.ada.call("message.edit", { message_id: secret.id, text: "lion two" });
    expect(kept(s)).not.toContain("zebra");
    await s.ben.call("message.react", { message_id: secret.id, emoji: "🎉" });
    await s.ada.call("message.edit", { message_id: secret.id, text: "tiger three" });
    // Whoever comes back now reads the text of now in each event.
    const texts = (await s.ben.call("event.list", { since })).items.filter(({ data }: any) => data.message?.id === secret.id).map(({ data }: any) => data.message.text);
    expect(texts).toEqual(["tiger three", "tiger three", "tiger three"]);
    await s.ada.call("message.delete", { message_id: secret.id });
    for (const word of ["zebra", "lion", "tiger", "giraffe"]) {
      expect(kept(s)).not.toContain(word);
      expect((await s.ada.call("search.messages", { query: word })).items).toEqual([]);
    }
    expect(kept(s)).not.toContain('"reactions":[{');
  });
  test("deleting a file takes its name out of the events too", async () => {
    await using s = await start();
    const { id } = await file(s.ada, "giraffe.txt");
    const sent = await say(s.ada, "Look", { files: [id] });
    const [his] = await heard(s.server, [s.ben], () => s.ada.call("file.delete", { file_id: id }));
    expect(his as unknown).toEqual([{ type: "message.updated", data: { message: { ...sent, files: [] }, thread: null } }]);
    expect(kept(s)).not.toContain("giraffe");
  });
});

describe("who a message is for", () => {
  test("handles in a text", async () => {
    await using s = await start();
    s.server.person("anna"); s.server.person("anna-lee"); s.server.person("anna.lee"); s.server.person("b_2");
    const names = new Map((await s.ada.call("user.list")).items.map(({ id, handle }) => [id, handle]));
    const fence = "```", tick = "`";
    for (const [text, ...who] of [
      ["hi @anna", "anna"], ["@Anna, look", "anna"], ["@anna.", "anna"], ["@anna's turn", "anna"], ["(@anna) **@ben**", "ben", "anna"], ["@anna-lee and @anna.lee", "anna-lee", "anna.lee"], ["@anna@ben", "anna"], ["`open @anna", "anna"],
      ["mail anna@ben.nl"], ["https://x.nl/@anna"], ["\\@anna"], ["@@anna"], ["é@anna"], ["@1anna"], ["田@anna"], ["_@anna"], [".@anna"], ["-@anna"], ["@annabel"], ["@ada"], ["@here @everyone"], ["@"], ["@-."],
      ["`@anna`"], [`${tick}${tick}a ${tick} @anna${tick}${tick} @ben`, "ben"], [`a\n${fence}\n@anna\n${fence}\n@ben`, "ben"], [`${fence}js\n@anna`], [`   ~~~~\n@anna\n~~~\n@anna\n~~~~~\n@ben`, "ben"], [`    ${fence}\n@anna`, "anna"],
      [`${fence}@ben${fence}\n@anna`, "anna"], ["@B_2--- @ben_", "ben", "b_2"], ["🎉@anna", "anna"], ["x\n@anna\n@ben", "ben", "anna"], ["@anna @ANNA", "anna"], ["@channel", "ben", "cara", "anna", "anna-lee", "anna.lee", "b_2"], ["`@channel`"],
      ["@channels"], ["@Channel.", "ben", "cara", "anna", "anna-lee", "anna.lee", "b_2"],
    ]) {
      const { mentions, notifies } = await say(s.ada, text!);
      expect([text, ...mentions.map((id) => names.get(id))]).toEqual([text, ...who]);
      expect(notifies).toEqual(mentions);
    }
  });
  test("the first reason that fits, and never the author, a stranger or somebody deactivated", async () => {
    await using s = await start();
    const bot = s.server.bot("bot", s.ada), away = s.server.person("away");
    s.server.person("gone");
    await bot.call("channel.join", { channel: 1 });
    await s.ada.call("channel.create", { name: "plans" });
    await s.ada.call("user.deactivate", { user: "gone" });
    expect(await say(s.ada, "@channel @bot @ada @gone @nobody")).toMatchObject({ mentions: [s.ben.id, s.cara.id, bot.id, away.id].sort((a, b) => a - b) });
    expect((await say(s.ada, "@channel")).mentions).not.toContain(bot.id); // every person, and no bot
    expect(await say(s.ada, "@ben @channel", { channel: "plans" })).toMatchObject({ mentions: [], notifies: [] });
    // In a direct message everyone, and `@channel` means nothing.
    const { id: channel } = await s.ada.call("dm.open", { users: ["ben", "cara"] });
    expect(await say(s.ada, "@channel @ben", { channel })).toMatchObject({ mentions: [s.ben.id], notifies: [s.ben.id, s.cara.id] });
    const alone = await s.ada.call("dm.open", { users: ["ada"] });
    expect(await say(s.ada, "@ada", { channel: alone.id })).toMatchObject({ mentions: [], notifies: [] });
  });
  test("a reply is for who wrote in the thread or was named in it", async () => {
    await using s = await start();
    const dan = s.server.person("dan"), eve = s.server.person("eve"), root = await say(s.ada, "Root, @dan"), thread = root.id;
    const reply = async (who: Client, text: string) => { const { mentions, notifies } = await say(who, text, { thread }); return [mentions, notifies]; };
    expect(await reply(s.ben, "One")).toEqual([[], [s.ada.id, dan.id]]);
    expect(await reply(s.cara, "Two, @eve")).toEqual([[eve.id], [s.ada.id, s.ben.id, dan.id, eve.id]]);
    expect(await reply(s.ada, "Three")).toEqual([[], [s.ben.id, s.cara.id, dan.id, eve.id]]);
    // Cara takes hers back: she and whom she named have no part in it any more. `@channel` never gives one.
    await s.cara.call("message.delete", { message_id: 3 });
    expect(await reply(s.ada, "Four, @channel")).toEqual([[s.ben.id, s.cara.id, dan.id, eve.id], [s.ben.id, s.cara.id, dan.id, eve.id]]);
    expect(await reply(s.ada, "Five")).toEqual([[], [s.ben.id, dan.id]]);
    // Who wrote the root has a part in it, also when it is deleted.
    await s.ada.call("message.delete", { message_id: thread });
    expect(await reply(s.ben, "Six")).toEqual([[], [s.ada.id]]);
  });
});

test("who is notified: the level of the channel, or else their own", async () => {
  await using s = await start();
  const { app } = s.server, told: number[][] = [], bot = s.server.bot("bot", s.ada), people: Record<string, Client> = { bot };
  (app.push as unknown as { notify: unknown }).notify = (_: Message, __: unknown, ids: number[]) => told.push(ids);
  // Each level as one's own; and `own` with that level on the channel over another one of one's own.
  for (const level of ["all", "mentions", "none"] as const) {
    people[level] = s.server.person(level === "all" ? "al" : level);
    await people[level]!.call("user.update", { notify: level });
    const here = (people[`${level}-here`] = s.server.person(`${level}-here`));
    await here.call("user.update", { notify: level === "none" ? "all" : "none" });
    await here.call("channel.set_notify", { channel: 1, notify: level });
  }
  people.gone = s.server.person("gone");
  await people.gone.call("user.update", { notify: "all" });
  await s.ada.call("user.deactivate", { user: "gone" });
  await s.ada.call("user.update", { notify: "all" });
  for (const who of [s.ben, s.cara]) await who.call("user.update", { notify: "none" });
  await bot.call("channel.join", { channel: 1 });
  const names = () => told.pop()!.map((id) => Object.keys(people).find((name) => people[name]!.id === id));
  const every = Object.values(people).map(({ handle }) => `@${handle}`).join(" "), high = ["all", "all-here"], both = ["all", "all-here", "mentions", "mentions-here"];

  const plain = await say(s.ada, "Hello");
  expect(names()).toEqual(high);
  const named = await say(s.ada, every);
  expect(names()).toEqual(both);
  await say(s.ada, "@channel");
  expect(names()).toEqual(both);
  await say(s.ada, "A reply", { thread: plain.id });
  expect(names()).toEqual([]);
  await say(s.ada, "A reply", { thread: named.id });
  expect(names()).toEqual(both);
  const { id: channel } = await s.ada.call("dm.open", { users: ["al", "mentions", "none"] });
  await say(s.ada, "Hello", { channel });
  expect(names()).toEqual(["all", "mentions"]);
  // Edits, deletes, reactions and a second try notify nobody.
  await say(s.ada, "x", { nonce: "n" });
  told.length = 0;
  await say(s.ada, "x", { nonce: "n" });
  await s.ada.call("message.edit", { message_id: plain.id, text: every });
  await s.ben.call("message.react", { message_id: plain.id, emoji: "🎉" });
  await s.ada.call("message.delete", { message_id: plain.id });
  expect(told.flat()).toEqual([]);
});

describe("reactions", () => {
  test("in the order each emoji came, and twice is once", async () => {
    await using s = await start();
    const { id: message_id } = await say(s.ada, "Hello"), add = (who: Client, emoji: string) => who.call("message.react", { message_id, emoji });
    let last: any;
    const [hers] = await heard(s.server, [s.cara], async () => {
      await add(s.cara, "🎉");
      await add(s.ada, "👍🏽");
      last = await add(s.ada, "🎉");
      expect(await add(s.ada, "🎉")).toEqual(last);
    });
    expect(last.reactions).toEqual([{ emoji: "🎉", user_ids: [s.cara.id, s.ada.id] }, { emoji: "👍🏽", user_ids: [s.ada.id] }]);
    expect(hers as unknown).toEqual([[s.cara, "🎉"], [s.ada, "👍🏽"], [s.ada, "🎉"]].map(([who, emoji]) => ({ type: "reaction.added", data: { channel_id: 1, message_id, emoji, user_id: (who as Client).id } })));
    const [gone] = await heard(s.server, [s.cara], async () => {
      for (let i = 0; i < 2; i++) expect((await s.ada.call("message.unreact", { message_id, emoji: "👍🏽" })).reactions).toEqual([{ emoji: "🎉", user_ids: [s.cara.id, s.ada.id] }]);
      expect((await s.ben.call("message.unreact", { message_id, emoji: "🎉" })).reactions[0]!.user_ids.length).toBe(2); // only one's own
    });
    expect(gone as unknown).toEqual([{ type: "reaction.removed", data: { channel_id: 1, message_id, emoji: "👍🏽", user_id: s.ada.id } }]);
    expect((await show(s.ben, message_id)).edited_at).toBeNull();
  });
  test("20 different ones, and one that is there takes more people", async () => {
    await using s = await start();
    const { id: message_id } = await say(s.ada, "Hello"), all = [..."🍎🍐🍊🍋🍌🍉🍇🍓🍈🍒🍑🥭🍍🥥🥝🍅🍆🥑🥦🥬"];
    expect(all.length).toBe(20);
    for (const emoji of all) await s.ada.call("message.react", { message_id, emoji });
    expect(await s.ben.fails("message.react", { message_id, emoji: "🎉" })).toMatchObject({ status: 409, code: "conflict", field: "emoji" });
    expect((await s.ben.call("message.react", { message_id, emoji: all[19]! })).reactions.map(({ emoji }) => emoji)).toEqual(all);
    await s.ada.call("message.unreact", { message_id, emoji: all[0]! });
    expect((await s.ben.call("message.react", { message_id, emoji: "🎉" })).reactions.length).toBe(20);
  });
  test("what is an emoji", async () => {
    await using s = await start();
    const { id: message_id } = await say(s.ada, "Hello");
    for (const emoji of ["", "a", "1", "🎉 ", "🎉\n", "a\u0301 ", "🎉\0", "🎉🎉🎉🎉🎉🎉🎉🎉x", "\ud83c", "x".repeat(40)]) for (const op of ["message.react", "message.unreact"] as const) expect(await s.ada.fails(op, { message_id, emoji })).toMatchObject({ status: 400, code: "invalid", field: "emoji" });
    for (const emoji of ["🎉🎉🎉🎉🎉🎉🎉🎉", "1️⃣", "👩‍👩‍👧‍👦", "❤️"]) expect((await s.ada.call("message.react", { message_id, emoji })).reactions.at(-1)!.emoji).toBe(emoji);
  });
  test("only by who is in the channel", async () => {
    await using s = await start();
    await s.ben.call("channel.create", { name: "plans" });
    const { id: message_id } = await say(s.ben, "x", { channel: "plans" });
    for (const op of ["message.react", "message.unreact"] as const) expect(await s.ada.fails(op, { message_id, emoji: "🎉" })).toMatchObject({ status: 403, message: "Join #plans first." });
  });
});
