import type { QueryClient } from "@tanstack/react-query";
import { store } from "@/lib/store";
import { call, type Schema } from "./client";
import { forgetMessages, lookAgain, patchLists, readAgain } from "./messages";

export type Event = Schema<"Event">;
export type Boot = Schema<"Boot">;

/** Where the cache keeps the answer of client.boot. */
export const BOOT = ["client.boot"] as const;
/** And that of server.info. */
export const INFO = ["server.info"] as const;
/** And who is in a channel, with its id behind it. */
export const MEMBERS = ["channel.members"] as const;
/** And the public channels, to look for one that you are not in. */
export const CHANNELS = ["channel.list"] as const;

export type Stream = {
  /** Since when it is lost, or null while it is there. */
  lostAt: number | null;
  /** When the next try is, while it is lost. */
  retryAt: number;
  /** The server's version, as its last ping said. */
  version: string | null;
  /** How many times it was up to date anew. The server that is there now may know nothing of what was said to the one before it. */
  rounds: number;
};
const stream = store<Stream>({ lostAt: null, retryAt: 0, version: null, rounds: 0 });
let openNow = () => {};

/** What there is to know of the event stream, for whoever says what is wrong with it. */
export const useStream = () => stream.use((now) => now);
export const useConnection = () => stream.use(({ lostAt }) => (lostAt === null ? "live" : "lost"));
/** Tries to connect at once, and not at `retryAt`. */
export const tryNow = () => openNow();

const SILENCE = 35_000; // the server sends a ping every 15 s
const SETTLED = 30_000;

/** 1, 2, 4, 8, 16, then 30 s, each times a random 0.5 to 1 so clients do not return together. */
export const backoff = (tries: number, random = Math.random) => Math.min(30_000, 1000 * 2 ** tries) * (0.5 + random() / 2);

type Handlers = {
  event: (event: Event) => void;
  /** Call client.boot, then connect again. */
  reset: () => void;
  /** `signed out` or `deactivated` */
  signedOut: (reason: string) => void;
};

/** Opens the event stream after `since` and keeps it open, until what it returns is called. */
export function connect(since: number, on: Handlers) {
  let seq = since, tries = 0, openedAt = Infinity, heardAt = 0, pinged = false;
  let socket: WebSocket | undefined, retry: ReturnType<typeof setTimeout> | undefined, silence: ReturnType<typeof setTimeout> | undefined;

  const drop = () => {
    clearTimeout(retry);
    clearTimeout(silence);
    const old = socket;
    socket = undefined; // its handlers stop here: a late close must not open a second connection
    old?.close();
  };
  const heard = () => {
    heardAt = Date.now();
    clearTimeout(silence);
    silence = setTimeout(lost, SILENCE);
  };
  const lost = (wait?: number) => {
    if (Date.now() - openedAt > SETTLED) tries = 0;
    openedAt = Infinity;
    drop();
    pinged = false;
    const delay = wait ?? backoff(tries++), now = Date.now();
    stream.set({ ...stream.get(), lostAt: stream.get().lostAt ?? now, retryAt: now + delay });
    retry = setTimeout(open, delay);
  };
  const open = () => {
    drop();
    const ws = (socket = new WebSocket(`/api/v1/events?since=${seq}`));
    heard(); // a connection that never opens is lost after the same time
    ws.onopen = () => { if (ws === socket) openedAt = Date.now(); };
    ws.onmessage = (message) => {
      if (ws !== socket) return;
      heard();
      const event = JSON.parse(message.data as string) as Event;
      if (event.type === "reset") return restart();
      if (event.type === "ping") {
        const { version } = event.data, old = stream.get();
        if (!pinged || old.version !== version) stream.set({ ...old, lostAt: null, version, rounds: old.rounds + (pinged ? 0 : 1) });
        pinged = true;
      } else if (event.seq == null || event.seq > seq) on.event(event); // else: applied before
      seq = Math.max(seq, event.seq ?? 0);
    };
    ws.onclose = ({ code, reason }) => {
      if (ws !== socket) return;
      if (code === 4401) { stop(); on.signedOut(reason); }
      else if (code === 4400) restart();
      else lost(code === 4429 ? 30_000 : undefined);
    };
  };
  const restart = () => { stop(); on.reset(); };

  const online = () => { tries = 0; open(); }; // the old connection may be on the old network
  openNow = online;
  const offline = () => lost();
  const shown = () => { if (!document.hidden && (!socket || Date.now() - heardAt > SILENCE)) { tries = 0; open(); } };
  window.addEventListener("online", online);
  window.addEventListener("offline", offline);
  document.addEventListener("visibilitychange", shown);
  const stop = () => {
    drop();
    if (openNow === online) openNow = () => {};
    window.removeEventListener("online", online);
    window.removeEventListener("offline", offline);
    document.removeEventListener("visibilitychange", shown);
  };
  open();
  return stop;
}

/** With this one in it: in place of the one with its id, or at the end. What an event leaves out, such as `me`, stays. */
const put = <T extends { id: number }>(all: T[], one: T) =>
  all.some(({ id }) => id === one.id) ? all.map((old) => (old.id === one.id ? { ...old, ...one } : old)) : [...all, one];

const MANY = 100; // and more: nobody counts further

/** Your place in a channel after a message in it (contract, section 5). One at or below `counted_to` is in the counts already. */
function counted(me: Schema<"Membership">, message: Schema<"Message">, mine: number): Schema<"Membership"> {
  const { id, user_id, thread_id, deleted_at, notifies } = message;
  if (id <= me.counted_to) return me;
  const next = { ...me, counted_to: id };
  if (user_id === mine || deleted_at !== null) return next;
  if (thread_id === null) next.unread_count = Math.min(MANY, me.unread_count + 1);
  if (notifies.includes(mine)) {
    next.mention_count = Math.min(MANY, me.mention_count + 1);
    if (thread_id !== null && !me.unread_thread_ids.includes(thread_id)) next.unread_thread_ids = [...me.unread_thread_ids, thread_id];
  }
  return next;
}

/** The newer of two: an answer that was read later than an event can be there already, and has counted further. */
const newerPlace = (old: Schema<"Membership"> | null | undefined, next: Schema<"Membership">) => (old && old.counted_to > next.counted_to ? old : next);

/** One event on what the app started with. Pure, and the same event twice changes nothing the second time. */
export function patchBoot(boot: Boot, event: Event): Boot {
  const mine = boot.me.user.id;
  const place = (membership: Schema<"Membership">, lay = newerPlace) =>
    boot.channels.map((channel) => (channel.id === membership.channel_id ? { ...channel, me: lay(channel.me, membership) } : channel));
  switch (event.type) {
    case "workspace.updated":
      return { ...boot, workspace: event.data.workspace };
    case "user.created":
    case "user.updated":
    case "user.deactivated": {
      const { user } = event.data;
      return { ...boot, users: put(boot.users, user), me: user.id === mine ? { ...boot.me, user } : boot.me };
    }
    case "presence":
      return { ...boot, active_user_ids: event.data.active_user_ids };
    case "channel.created":
    case "channel.updated":
    case "channel.archived":
    case "channel.unarchived":
    case "member.joined":
    case "member.left": {
      // Only your own channels are in there, and public ones that you have left since. Events say of every public one what happens to it.
      const { data: { channel }, type } = event, known = boot.channels.some(({ id }) => id === channel.id);
      const me = "user_id" in event.data && event.data.user_id === mine;
      if (me && type === "member.left") {
        // Nobody may still read the name of a private one here.
        if (channel.kind !== "public") return { ...boot, channels: boot.channels.filter(({ id }) => id !== channel.id) };
        return known ? { ...boot, channels: put(boot.channels, { ...channel, me: null }) } : boot;
      }
      const joins = me ? type === "member.joined" : type === "channel.created" && channel.kind === "dm"; // nobody joins one of those later
      return known || joins ? { ...boot, channels: put(boot.channels, channel) } : boot;
    }
    case "message.created": {
      const { message } = event.data, { channel_id, id, created_at } = message;
      return { ...boot, channels: boot.channels.map((channel) => {
        if (channel.id !== channel_id) return channel;
        const newest = (channel.last_message_id ?? 0) < id ? { last_message_id: id, last_message_at: created_at } : {};
        return { ...channel, ...newest, ...(channel.me && { me: counted(channel.me, message, mine) }) };
      }) };
    }
    case "read.updated":
      return { ...boot, channels: place(event.data.membership) };
    case "notify.updated": {
      const { notify, membership } = event.data;
      // The level is new also when the counts beside it are not.
      return { ...boot, me: { ...boot.me, notify }, channels: membership ? place(membership, (old, next) => ({ ...newerPlace(old, next), notify: next.notify })) : boot.channels };
    }
    default:
      return boot;
  }
}

/** A channel as an answer has it, with your own place in it. For your own changes: their event says the same, before or after. */
export const putChannel = (qc: QueryClient, channel: Schema<"Channel">) =>
  qc.setQueryData<Boot>(BOOT, (boot) => {
    if (!boot) return;
    const { last_message_id = null, last_message_at = null, me: old } = boot.channels.find(({ id }) => id === channel.id) ?? {};
    // An event can have told of a newer message since the server read this.
    const newer = (last_message_id ?? 0) > (channel.last_message_id ?? 0) ? { last_message_id, last_message_at } : {};
    return { ...boot, channels: put(boot.channels, { ...channel, ...newer, ...(channel.me && { me: newerPlace(old, channel.me) }) }) };
  });

/** Your place in a channel, from the answer of an operation. */
export const putPlace = (qc: QueryClient, membership: Schema<"Membership">) =>
  qc.setQueryData<Boot>(BOOT, (boot) => boot && patchBoot(boot, { type: "read.updated", at: 0, data: { membership } }));

const place = (qc: QueryClient, channel: number) => qc.getQueryData<Boot>(BOOT)?.channels.find(({ id }) => id === channel)?.me;
const counting = new Set<number>();

/** Has the server count again: what an edit or a deletion does to the counts one cannot see from here. */
async function recount(qc: QueryClient, channel: number) {
  if (counting.has(channel)) return;
  counting.add(channel);
  await Promise.resolve(); // the events of one frame are one question
  counting.delete(channel);
  // What fails is right again with the next change, or once the channel is read.
  const answer = await call("channel.show", { channel }).catch(() => undefined);
  if (!answer) return;
  putChannel(qc, answer);
  // Messages came in meanwhile, so the counts are still those of before.
  if ((place(qc, channel)?.counted_to ?? 0) > (answer.me?.counted_to ?? Infinity)) setTimeout(() => void recount(qc, channel), 200);
}

/** The channels that somebody took you out of: whoever reads there is told. */
export const removedFrom = new Set<number>();

const typing = store<ReadonlyMap<number, readonly number[]>>(new Map());
const NOBODY: readonly number[] = [];
const TYPES = 5000; // ms
const ends = new Map<string, ReturnType<typeof setTimeout>>();

function types(channel: number, user: number, on: boolean) {
  const key = `${channel}/${user}`, now = typing.get().get(channel) ?? NOBODY;
  clearTimeout(ends.get(key));
  ends.delete(key);
  if (on) ends.set(key, setTimeout(() => types(channel, user, false), TYPES));
  if (now.includes(user) !== on) typing.set(new Map(typing.get()).set(channel, on ? [...now, user] : now.filter((id) => id !== user)));
}

/** Who is writing in a channel, for 5 seconds after each sign of it or until their message is there. */
export const useTyping = (channel: number) => typing.use((all) => all.get(channel) ?? NOBODY) as number[];

/** Every change of server data that somebody else can make goes through here. */
export function applyEvent(qc: QueryClient, event: Event) {
  qc.setQueryData<Boot>(BOOT, (boot) => boot && patchBoot(boot, event));
  patchLists(qc, event);
  if (event.type === "workspace.updated") {
    const { name } = event.data.workspace;
    qc.setQueryData<Schema<"ServerInfo">>(INFO, (info) => info && { ...info, name });
  }
  if (event.type === "typing") types(event.data.channel_id, event.data.user_id, true);
  if ("message" in event.data) {
    const { id, channel_id, user_id } = event.data.message;
    if (event.type === "message.created") types(channel_id, user_id, false);
    else if (id > (place(qc, channel_id)?.last_read_id ?? Infinity)) void recount(qc, channel_id);
  }
  // Read again, and not written into it: a list that is on its way may have been read before this happened.
  if (!("channel" in event.data)) return;
  const { channel: { id, kind } } = event.data;
  readAgain(qc, { queryKey: CHANNELS });
  if (event.type !== "member.joined" && event.type !== "member.left") return;
  const { user_id, by_id } = event.data;
  readAgain(qc, { queryKey: [...MEMBERS, id] });
  if (user_id !== qc.getQueryData<Boot>(BOOT)?.me.user.id) return;
  if (event.type === "member.joined") {
    removedFrom.delete(id);
    // From now on the events tell you of each message there, and not of those since you read the list.
    lookAgain(qc, id);
  } else {
    if (by_id !== user_id) removedFrom.add(id);
    if (kind !== "public") forgetMessages(qc, id);
  }
}

/** After a `reset` events can be missing. Boot first, the lists after it: a list read before boot's seq can miss a message for good. */
export async function startOver(qc: QueryClient) {
  await qc.refetchQueries({ queryKey: BOOT });
  patchLists(qc, { type: "reset", at: Date.now(), data: {} }); // for the pages that are on their way
  readAgain(qc, { predicate: ({ queryKey }) => queryKey[0] !== BOOT[0] });
}
