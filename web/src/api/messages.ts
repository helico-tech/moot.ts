import type { QueryClient, QueryFilters } from "@tanstack/react-query";
import { call, type Schema } from "./client";
import type { Event } from "./events";

export type Message = Schema<"Message">;
/** One that I sent and that the server has not answered for yet: `id` is negative and `nonce` is set. `failed`: why it was not sent. */
export type Pending = { message: Message; failed: string | null };
/** One run of the messages of a channel, or of the replies in a thread, oldest first. */
export type Page = Schema<"MessagePage"> & {
  /** What came in while newer messages are missing between it and this run. */
  beyond?: Message[];
  /** Shown after the last one, once no newer messages are missing. */
  pending?: Pending[];
};

/** Where the cache keeps the messages of a channel. */
export const listKey = (channel: number) => ["message.list", channel] as const;
/** And a thread: its replies, with the message that it hangs from as `root`. */
export const threadKey = (root: number) => ["message.thread", root] as const;
const THREADS = ["message.thread"] as const;
type Key = ReturnType<typeof listKey> | ReturnType<typeof threadKey>;
const keyOf = (channel: number, thread: number | null): Key => (thread === null ? listKey(channel) : threadKey(thread));

const shown = (m: Message) => m.deleted_at === null || m.reply_count > 0;

/** Without the pending one that this message is. */
function arrived(page: Page, { nonce, user_id }: Message): Page {
  const rest = page.pending?.filter(({ message }) => message.nonce !== nonce || message.user_id !== user_id);
  return nonce === null || rest?.length === page.pending?.length ? page : { ...page, pending: rest };
}

/** Makes the page hold this message: in place of the one with its id, and of the pending one with its nonce. */
export function put(from: Page, message: Message): Page {
  const page = arrived(from, message);
  const rest = page.items.filter((m) => m.id !== message.id), known = rest.length < page.items.length;
  const first = page.items[0], last = page.items.at(-1);
  // A message outside what is loaded arrives when the reader scrolls there.
  if (!known && page.has_older && first && message.id < first.id) return page;
  if (!known && page.has_newer && (!last || message.id > last.id)) {
    return { ...page, beyond: [...(page.beyond ?? []).filter((m) => m.id !== message.id), ...(shown(message) ? [message] : [])] };
  }
  if (!shown(message)) return known ? { ...page, items: rest } : page;
  // By id, not at the end: the answer to my own message can overtake somebody else's event.
  return { ...page, items: rest.toSpliced(rest.findLastIndex((m) => m.id < message.id) + 1, 0, message) };
}

/** The same page with another version of one message of it, wherever that is. The one that is gone after it goes. */
function change(page: Page, id: number, to: (message: Message) => Message): Page {
  const has = (m: Message) => m.id === id, each = (all: Message[]) => all.map((m) => (has(m) ? to(m) : m)).filter(shown);
  const items = page.items.some(has) ? each(page.items) : page.items, beyond = page.beyond?.some(has) ? each(page.beyond) : page.beyond;
  const root = page.root && has(page.root) ? to(page.root) : page.root;
  return items === page.items && beyond === page.beyond && root === page.root ? page : { ...page, items, beyond, root };
}

function react(message: Message, emoji: string, user: number, on: boolean): Message {
  const old = message.reactions.find((r) => r.emoji === emoji);
  if ((old?.user_ids.includes(user) ?? false) === on) return message;
  const user_ids = on ? [...(old?.user_ids ?? []), user] : old!.user_ids.filter((id) => id !== user);
  const reactions = old ? message.reactions.map((r) => (r === old ? { emoji, user_ids } : r)) : [...message.reactions, { emoji, user_ids }];
  return { ...message, reactions: reactions.filter((r) => r.user_ids.length > 0) };
}

/** One event on one page: of a channel, or of the thread under `thread`. Pure, and the same event twice changes nothing the second time. */
export function patchPage(page: Page, event: Event, thread: number | null = null): Page {
  switch (event.type) {
    case "message.created":
    case "message.updated":
    case "message.deleted": {
      const { message, thread: state } = event.data;
      const next = message.thread_id === thread ? put(page, message) : message.id === thread ? { ...page, root: message } : page;
      return state ? change(next, state.id, (root) => ({ ...root, ...state })) : next;
    }
    case "reaction.added":
    case "reaction.removed": {
      const { message_id, emoji, user_id } = event.data;
      return change(page, message_id, (message) => react(message, emoji, user_id, event.type === "reaction.added"));
    }
    default:
      return page;
  }
}

// The last events. A page that the server read before an event can arrive after it.
const recent: Event[] = [];

/** The channel that an event about messages is about. */
const channelOf = ({ data }: Event) => ("message" in data ? data.message.channel_id : "message_id" in data ? data.channel_id : undefined);

/** Every thread that is cached, with its root. */
const threads = (qc: QueryClient) => qc.getQueriesData<Page>({ queryKey: THREADS }).map(([key]) => key[1] as number);

/** An event about messages, on every list that it is for. */
export function patchLists(qc: QueryClient, event: Event) {
  recent.push(event);
  if (recent.length > 1000) recent.shift();
  const channel = channelOf(event);
  if (channel === undefined) return;
  qc.setQueryData<Page>(listKey(channel), (page) => page && patchPage(page, event));
  for (const root of threads(qc)) qc.setQueryData<Page>(threadKey(root), (page) => page && patchPage(page, event, root));
}

/** My own reaction on every list that has the message: at once, before the server says so, and back when it says no. */
export function putReaction(qc: QueryClient, { channel_id, id }: Message, emoji: string, user: number, on: boolean) {
  const patch = (page: Page | undefined) => page && change(page, id, (message) => react(message, emoji, user, on));
  qc.setQueryData<Page>(listKey(channel_id), patch);
  for (const root of threads(qc)) qc.setQueryData<Page>(threadKey(root), patch);
}

/** A message as an answer has it, on every list that it belongs to, in place of the pending one with its nonce. Its event says the same, before or after. */
export function putMessage(qc: QueryClient, message: Message, thread: Schema<"ThreadState"> | null = null) {
  const said = { type: "message.updated", at: 0, data: { message, thread } } as const;
  qc.setQueryData<Page>(listKey(message.channel_id), (page) => page && patchPage(page, said));
  for (const root of [message.id, message.thread_id]) if (root !== null) qc.setQueryData<Page>(threadKey(root), (page) => page && patchPage(page, said, root));
}

/** Shows a message that is on its way. One with its nonce that is there already is it: that was not sent before. */
export const addPending = (qc: QueryClient, key: Key, pending: Pending) =>
  qc.setQueryData<Page>(key, (page) => {
    if (!page) return page;
    const { nonce, user_id } = pending.message, all = page.pending ?? [];
    if (page.items.some((m) => m.nonce !== null && m.nonce === nonce && m.user_id === user_id)) return page; // its event was faster
    return { ...page, pending: all.some(({ message }) => message.nonce === nonce) ? all.map((one) => (one.message.nonce === nonce ? pending : one)) : [...all, pending] };
  });

/** It was not sent, and why. */
export const failPending = (qc: QueryClient, key: Key, nonce: string, why: string) =>
  qc.setQueryData<Page>(key, (page) => page && { ...page, pending: page.pending?.map((one) => (one.message.nonce === nonce ? { ...one, failed: why } : one)) });

/** Nobody wants to send it any more. */
export const dropPending = (qc: QueryClient, key: Key, nonce: string) =>
  qc.setQueryData<Page>(key, (page) => page && { ...page, pending: page.pending?.filter(({ message }) => message.nonce !== nonce) });

/** A page that was read again, with what is still on its way in the one that it replaces. The server knows nothing of that. */
export function keepPending(qc: QueryClient, key: Key, page: Page): Page {
  const pending = qc.getQueryData<Page>(key)?.pending;
  return pending?.length ? page.items.reduce(arrived, { ...page, pending }) : page;
}

/** Events can have told of too little before this one: in the channel that somebody joins, and anywhere after a reset. */
const gap = (event: Event, channel: number) => event.type === "reset" || (event.type === "member.joined" && event.data.channel.id === channel);

type Where = { before?: number; after?: number; around?: number };

/** Reads a page, and lays the events on it that came in while it was on its way. With a gap among them it reads once more. */
export async function readPage(channel: number, where: Where = {}, signal?: AbortSignal, thread: number | null = null): Promise<Page> {
  const last = recent.at(-1);
  let page: Page = await call("message.list", { channel, limit: 50, ...(thread !== null && { thread }), ...where }, signal);
  const since = recent.slice(last ? recent.indexOf(last) + 1 : 0);
  if (since.some((event) => gap(event, channel))) return readPage(channel, where, signal, thread);
  for (const event of since) if (channelOf(event) === channel) page = patchPage(page, event, thread);
  return page;
}

/** Puts the messages before the first one on top of what is cached when they arrive, not when they were asked for. */
export async function loadOlder(qc: QueryClient, channel: number, thread: number | null = null) {
  const key = keyOf(channel, thread), first = qc.getQueryData<Page>(key)?.items[0];
  if (!first) return;
  const older = await readPage(channel, { before: first.id }, undefined, thread), before = older.items.filter((m) => m.id < first.id);
  qc.setQueryData<Page>(key, (page) => page && (page.items[0]?.id === first.id ? { ...page, items: [...before, ...page.items], has_older: older.has_older } : page));
}

/** The same with the messages after the last one, at the end. */
export async function loadNewer(qc: QueryClient, channel: number, thread: number | null = null) {
  const key = keyOf(channel, thread), known = qc.getQueryData<Page>(key);
  if (!known) return;
  const last = known.items.at(-1)?.id ?? 0, newer = await readPage(channel, { after: last }, undefined, thread);
  // Up to here nothing is missing. What events have told of after that waits until the messages before it are there.
  const end = newer.has_newer ? (newer.items.at(-1)?.id ?? last) : Infinity;
  qc.setQueryData<Page>(key, (page) => {
    if (!page || (last > 0 && !page.items.some((m) => m.id === last))) return page;
    const read = new Set(newer.items.map((m) => m.id));
    const told = [...page.items, ...(page.beyond ?? [])].filter((m) => m.id > last && !read.has(m.id));
    const items = [...page.items.filter((m) => m.id <= last), ...newer.items, ...told.filter((m) => m.id < end)].sort((a, b) => a.id - b.id);
    return newer.items.reduce(arrived, { ...page, items, has_newer: newer.has_newer, beyond: told.filter((m) => m.id > end) });
  });
}

/** Reads lists again that can be out of date. One that is on its way starts over: TanStack alone does that only when there is an older answer. */
export function readAgain(qc: QueryClient, which: QueryFilters) {
  void qc.cancelQueries(which);
  void qc.invalidateQueries(which);
}

/** For when there can be messages that no event has told of: reads on after the last one that is there. */
export function lookAgain(qc: QueryClient, channel: number) {
  const queryKey = listKey(channel);
  const page = qc.getQueryData<Page>(queryKey);
  if (!page || qc.isFetching({ queryKey })) return readAgain(qc, { queryKey });
  if (page.has_newer) return; // the reader gets there by loadNewer or a jump, and readPage sees to one that is on its way
  // When that fails the list does it, as soon as somebody reads there.
  loadNewer(qc, channel).catch(() => qc.setQueryData<Page>(queryKey, (page) => page && { ...page, has_newer: true }));
}

/** Nobody may still read here what was written in a channel that is closed to them. A list that still shows would ask for it again: that one goes with a second call, once it is gone. */
export function forgetMessages(qc: QueryClient, channel: number) {
  qc.removeQueries({ queryKey: listKey(channel), type: "inactive" });
  qc.removeQueries({ queryKey: THREADS, type: "inactive", predicate: ({ state }) => (state.data as Page | undefined)?.root?.channel_id === channel });
}
