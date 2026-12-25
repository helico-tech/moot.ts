import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "bun:test";
import type { Schema } from "./client";
import { applyEvent, BOOT, type Boot, type Event, startOver } from "./events";
import { addPending, dropPending, failPending, forgetMessages, keepPending, listKey, loadNewer, loadOlder, lookAgain, type Message, type Page, patchPage, put, putMessage, putReaction, readPage, threadKey } from "./messages";

const message = (id: number, more: Partial<Message> = {}): Message => ({
  id, channel_id: 1, user_id: 2, text: `number ${id}`, thread_id: null, nonce: null, created_at: id * 1000, edited_at: null, deleted_at: null,
  reply_count: 0, last_reply_at: null, reply_user_ids: [], reactions: [], mentions: [], notifies: [], files: [], ...more,
} as Message);
const page = (ids: number[], more: Partial<Page> = {}): Page => ({ items: ids.map((id) => message(id)), has_older: false, has_newer: false, root: null, ...more } as Page);
const created = (m: Message, seq = m.id): Event => ({ seq, at: 1, type: "message.created", data: { message: m, thread: null } });
const ids = (from: Page | undefined) => from?.items.map(({ id }) => id);

/** The server's side: what `message.list` answers, once it does. */
function server(...answers: (Page | Error)[]) {
  const asked: unknown[] = [], held: (() => void)[] = [];
  vi.stubGlobal("fetch", async (_: string, { body }: { body: string }) => {
    asked.push(JSON.parse(body));
    const answer = answers.shift()!;
    await new Promise<void>((go) => held.push(go));
    if (answer instanceof Error) throw answer;
    return Response.json(answer);
  });
  return { asked, answer: () => held.shift()!() };
}
afterEach(() => vi.unstubAllGlobals());

const cache = (start?: Page) => {
  const qc = new QueryClient();
  if (start) qc.setQueryData<Page>(listKey(1), start);
  return { qc, now: () => qc.getQueryData<Page>(listKey(1)) };
};

test("a new message comes at the end of its channel and of no other, and twice is once", () => {
  const { qc, now } = cache(page([1, 2]));
  const other = page([1]);
  qc.setQueryData<Page>(listKey(2), other);
  applyEvent(qc, created(message(3)));
  const once = now();
  expect(ids(once)).toEqual([1, 2, 3]);
  applyEvent(qc, created(message(3)));
  expect(now()).toEqual(once);
  expect(qc.getQueryData(listKey(2))).toBe(other);
  expect(patchPage(once!, created(message(4, { thread_id: 2 })))).toBe(once!); // a reply is not in the channel
});

test("a new message moves its channel up in what the app started with", () => {
  const { qc } = cache(), channel = (id: number) => ({ id, last_message_id: id === 1 ? null : 5, last_message_at: null });
  qc.setQueryData<Boot>(BOOT, { me: { user: { id: 1 } }, channels: [channel(1), channel(2)] } as unknown as Boot);
  const last = () => qc.getQueryData<Boot>(BOOT)!.channels.map((c) => [c.last_message_id, c.last_message_at]);
  applyEvent(qc, created(message(7)));
  expect(last()).toEqual([[7, 7000], [5, null]]);
  applyEvent(qc, created(message(6)));
  expect(last()).toEqual([[7, 7000], [5, null]]);
});

test("a message stands by its id: my answer can overtake the event of another one", () => {
  const mine = put(page([1, 5]), message(8, { user_id: 1, nonce: "a" }));
  expect(ids(mine)).toEqual([1, 5, 8]);
  expect(ids(put(mine, message(7)))).toEqual([1, 5, 7, 8]);
  expect(ids(put(mine, message(9, { user_id: 3, nonce: "a" })))).toEqual([1, 5, 8, 9]); // the nonce of another person
});

const pending = (nonce: string, id = -1) => ({ message: message(id, { user_id: 1, nonce }), failed: null });
const waiting = (page: Page | undefined) => page?.pending?.map(({ message, failed }) => [message.nonce, failed]);

test("what I send shows once, by its event and by its answer, in either order", () => {
  const sent = message(8, { user_id: 1, nonce: "a" });
  const ways = { event: (qc: QueryClient) => applyEvent(qc, created(sent)), answer: (qc: QueryClient) => putMessage(qc, sent) };
  for (const order of [[ways.event, ways.answer], [ways.answer, ways.event]]) {
    const { qc, now } = cache(page([1, 5]));
    addPending(qc, listKey(1), pending("a"));
    addPending(qc, listKey(1), pending("b", -2));
    expect(waiting(now())).toEqual([["a", null], ["b", null]]);
    order[0]!(qc);
    expect([ids(now()), waiting(now())]).toEqual([[1, 5, 8], [["b", null]]]);
    order[1]!(qc);
    expect([ids(now()), waiting(now())]).toEqual([[1, 5, 8], [["b", null]]]);
    addPending(qc, listKey(1), pending("a")); // too late: it is there
    expect(waiting(now())).toEqual([["b", null]]);
  }
});

test("what is not sent says so, can be tried again and can go, and stays when the list is read again", () => {
  const { qc, now } = cache(page([1]));
  addPending(qc, listKey(1), pending("a"));
  failPending(qc, listKey(1), "a", "Not sent.");
  expect(waiting(now())).toEqual([["a", "Not sent."]]);
  expect(waiting(keepPending(qc, listKey(1), page([1, 2])))).toEqual([["a", "Not sent."]]);
  expect(waiting(keepPending(qc, listKey(1), { ...page([]), items: [message(3, { user_id: 1, nonce: "a" })] }))).toEqual([]);
  addPending(qc, listKey(1), pending("a", -3));
  expect(waiting(now())).toEqual([["a", null]]);
  dropPending(qc, listKey(1), "a");
  expect(waiting(now())).toEqual([]);
});

/** What is left of one, as `message.deleted` has it. */
const gone = (id: number, more: Partial<Message> = {}) => message(id, { text: "", deleted_at: 9, ...more });
const told = (type: "message.created" | "message.updated" | "message.deleted", m: Message, thread: Partial<Schema<"ThreadState">> | null = null): Event =>
  ({ seq: 50, at: 1, type, data: { message: m, thread: thread && { id: m.thread_id!, reply_count: 0, last_reply_at: null, reply_user_ids: [], ...thread } } });
const reaction = (type: "reaction.added" | "reaction.removed", message_id: number, emoji: string, user_id: number): Event => ({ seq: 51, at: 1, type, data: { channel_id: 1, message_id, emoji, user_id } });

test.each([
  ["an edit", told("message.updated", message(2, { text: "better", edited_at: 5 })), (p: Page) => p.items[1]!.text, "better"],
  ["a deletion", told("message.deleted", gone(2)), ids, [1, 3]],
  ["the deletion of one with answers", told("message.deleted", gone(2, { reply_count: 1 })), ids, [1, 2, 3]],
  ["an answer", told("message.created", message(4, { thread_id: 2 }), { reply_count: 3, last_reply_at: 7, reply_user_ids: [5] }), (p: Page) => [ids(p), p.items[1]!.reply_count, p.items[1]!.reply_user_ids], [[1, 2, 3], 3, [5]]],
  ["a reaction", reaction("reaction.added", 2, "🎉", 4), (p: Page) => p.items[1]!.reactions, [{ emoji: "👍", user_ids: [7] }, { emoji: "🎉", user_ids: [4] }]],
  ["the same reaction of another person", reaction("reaction.added", 2, "👍", 4), (p: Page) => p.items[1]!.reactions, [{ emoji: "👍", user_ids: [7, 4] }]],
  ["the last of a reaction, taken back", reaction("reaction.removed", 2, "👍", 7), (p: Page) => p.items[1]!.reactions, []],
  ["a reaction that nobody has, taken back", reaction("reaction.removed", 2, "🎉", 7), (p: Page) => p.items[1]!.reactions, [{ emoji: "👍", user_ids: [7] }]],
] as [string, Event, (page: Page) => unknown, unknown][])("%s, once and twice", (_, event, look, expected) => {
  const start = { ...page([1, 2, 3]), items: [message(1), message(2, { reactions: [{ emoji: "👍", user_ids: [7] }] }), message(3)] };
  const once = patchPage(start, event);
  expect(look(once)).toEqual(expected);
  expect(patchPage(once, event)).toEqual(once);
});

test("a deleted message goes with its last answer", () => {
  const start = { ...page([]), items: [message(1), gone(2, { reply_count: 1 })] };
  expect(ids(patchPage(start, told("message.deleted", gone(5, { thread_id: 2 }), { reply_count: 0 })))).toEqual([1]);
});

test("a thread has its answers and its root, and no other message", () => {
  const { qc } = cache(page([2])), now = () => qc.getQueryData<Page>(threadKey(2))!;
  qc.setQueryData<Page>(threadKey(2), page([3], { root: message(2, { reply_count: 1 }) }));
  applyEvent(qc, created(message(4)));
  applyEvent(qc, told("message.created", message(5, { thread_id: 2 }), { reply_count: 2 }));
  applyEvent(qc, told("message.created", message(6, { thread_id: 4 }), { reply_count: 1 }));
  expect([ids(now()), now().root!.reply_count]).toEqual([[3, 5], 2]);
  applyEvent(qc, reaction("reaction.added", 5, "🎉", 1));
  applyEvent(qc, told("message.deleted", gone(2, { reply_count: 2 })));
  expect([now().items[1]!.reactions.length, now().root!.deleted_at]).toEqual([1, 9]);
  putReaction(qc, message(5, { thread_id: 2 }), "🎉", 1, false);
  expect(now().items[1]!.reactions).toEqual([]);
  forgetMessages(qc, 1);
  expect([now(), qc.getQueryData(listKey(1))] as unknown[]).toEqual([undefined, undefined]);
});

test("what is outside the loaded messages waits until the reader is there", () => {
  const start = page([10, 11], { has_older: true, has_newer: true });
  expect(put(start, message(3))).toBe(start);
  const news = put(put(start, message(30)), message(30));
  expect([ids(news), news.beyond?.map(({ id }) => id)]).toEqual([[10, 11], [30]]);
});

test("an event that overtakes the answer of the server is on the page", async () => {
  const { qc } = cache(), { answer } = server(page([1, 2]));
  const read = readPage(1);
  applyEvent(qc, created(message(3)));
  applyEvent(qc, created(message(4, { channel_id: 2 })));
  answer();
  expect(ids(await read)).toEqual([1, 2, 3]);
});

test("older messages come on top of what is there when they arrive", async () => {
  const { qc, now } = cache(page([10, 11], { has_older: true })), { asked, answer } = server(page([8, 9], { has_older: true, has_newer: true }));
  const loading = loadOlder(qc, 1);
  applyEvent(qc, created(message(12)));
  answer();
  await loading;
  expect(asked).toEqual([{ channel: 1, limit: 50, before: 10 }]);
  expect(now()).toMatchObject({ has_older: true, has_newer: false });
  expect(ids(now())).toEqual([8, 9, 10, 11, 12]);
});

test("a page that comes when the list was replaced meanwhile is dropped", async () => {
  for (const load of [loadOlder, loadNewer]) {
    const { qc, now } = cache(page([10, 11], { has_older: true, has_newer: true })), { answer } = server(page([8, 9]));
    const loading = load(qc, 1), jumped = page([50, 51], { has_older: true });
    qc.setQueryData<Page>(listKey(1), jumped);
    answer();
    await loading;
    expect(now(), load.name).toEqual(jumped);
  }
});

test("newer messages come below, and with the last of them those that events have told of", async () => {
  const { qc, now } = cache(page([10, 11], { has_newer: true })), { asked, answer } = server(page([12, 13], { has_older: true, has_newer: true }), page([14, 15], { has_older: true }));
  applyEvent(qc, created(message(15)));
  let loading = loadNewer(qc, 1);
  applyEvent(qc, created(message(16)));
  answer();
  await loading;
  expect([ids(now()), now()!.has_newer, now()!.beyond?.map(({ id }) => id)]).toEqual([[10, 11, 12, 13], true, [15, 16]]);
  loading = loadNewer(qc, 1);
  answer();
  await loading;
  expect(asked).toEqual([{ channel: 1, limit: 50, after: 11 }, { channel: 1, limit: 50, after: 13 }]);
  expect([ids(now()), now()!.has_newer, now()!.beyond]).toEqual([[10, 11, 12, 13, 14, 15, 16], false, []]);
  applyEvent(qc, created(message(17)));
  expect(ids(now())?.at(-1)).toBe(17);
});

test("looking again finds what no event has told of, before what an event has", async () => {
  const { qc, now } = cache(page([1, 2])), { answer } = server(page([3, 4], { has_older: true }));
  lookAgain(qc, 1);
  applyEvent(qc, created(message(5)));
  answer();
  await vi.waitFor(() => expect(ids(now())).toEqual([1, 2, 3, 4, 5]));
  expect(now()!.has_newer).toBe(false);
});

test("more than a page of those leaves the rest for the reader, and nothing is skipped", async () => {
  const { qc, now } = cache(page([1, 2])), { answer } = server(page([3, 4], { has_older: true, has_newer: true }));
  lookAgain(qc, 1);
  applyEvent(qc, created(message(9)));
  answer();
  await vi.waitFor(() => expect(ids(now())).toEqual([1, 2, 3, 4]));
  expect([now()!.has_newer, now()!.beyond?.map(({ id }) => id)]).toEqual([true, [9]]);
});

test("looking again that fails is done by the list", async () => {
  const { qc, now } = cache(page([1, 2])), { answer } = server(new Error("no network"));
  lookAgain(qc, 1);
  answer();
  await vi.waitFor(() => expect(now()!.has_newer).toBe(true));
});

test("the messages that came between reading and joining a channel are looked for", async () => {
  const { qc, now } = cache(page([1])), { asked, answer } = server(page([2], { has_older: true }));
  const channel = { id: 1, kind: "public", name: "photography" } as never;
  qc.setQueryData<Boot>(BOOT, { me: { user: { id: 1 } }, channels: [] } as unknown as Boot);
  applyEvent(qc, { seq: 1, at: 1, type: "member.joined", data: { channel, user_id: 7, by_id: 7 } });
  expect(asked).toEqual([]);
  applyEvent(qc, { seq: 2, at: 1, type: "member.joined", data: { channel, user_id: 1, by_id: 1 } });
  answer();
  await vi.waitFor(() => expect(ids(now())).toEqual([1, 2]));
});

test("a list that is on its way starts over when events can have told of too little", async () => {
  const ways = { "joining a channel": (qc: QueryClient) => lookAgain(qc, 1), "a reset": startOver };
  for (const [name, again] of Object.entries(ways)) for (const before of [undefined, page([1])]) {
    const { qc, now } = cache(before), { asked, answer } = server(page([1]), page([1, 2]));
    const stop = new QueryObserver(qc, { queryKey: listKey(1), queryFn: ({ signal }) => readPage(1, {}, signal) }).subscribe(() => {});
    expect(asked.length).toBe(1); // and the server has read it, before number 2
    void again(qc);
    await vi.waitFor(() => expect(asked.length, name).toBe(2));
    answer();
    answer();
    await vi.waitFor(() => expect(ids(now()), name).toEqual([1, 2]));
    applyEvent(qc, created(message(3)));
    expect(ids(now()), name).toEqual([1, 2, 3]);
    stop();
  }
});

test("newer messages that are on their way are read once more when events can have told of too little", async () => {
  const ways = {
    "joining a channel": (qc: QueryClient) => {
      qc.setQueryData<Boot>(BOOT, { me: { user: { id: 1 } }, channels: [] } as unknown as Boot);
      applyEvent(qc, { seq: 1, at: 1, type: "member.joined", data: { channel: { id: 1, kind: "public" } as never, user_id: 1, by_id: 1 } });
    },
    "a reset": startOver,
  };
  for (const [name, again] of Object.entries(ways)) {
    const { qc, now } = cache(page([10, 11], { has_newer: true })), { asked, answer } = server(page([12, 13]), page([12, 13, 14]));
    const loading = loadNewer(qc, 1); // the server has read them, before number 14
    await again(qc);
    answer();
    await vi.waitFor(() => expect(asked, name).toEqual(Array(2).fill({ channel: 1, limit: 50, after: 11 })));
    answer();
    await loading;
    applyEvent(qc, created(message(15)));
    expect([ids(now()), now()!.has_newer], name).toEqual([[10, 11, 12, 13, 14, 15], false]);
  }
});
