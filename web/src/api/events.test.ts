import { QueryClient } from "@tanstack/react-query";
import { expect, test, vi } from "bun:test";
import type { Schema } from "./client";
import { applyEvent, backoff, BOOT, type Boot, CHANNELS, type Event, INFO, MEMBERS, putChannel, removedFrom } from "./events";
import { listKey } from "./messages";

const user = (id: number, name: string): Schema<"User"> => ({
  id, kind: "human", handle: name.toLowerCase(), name, role: "member", status: "", avatar_url: null, created_at: 1, deactivated_at: null,
});
const place = (channel_id: number, counted_to = 0): Schema<"Membership"> => ({
  channel_id, last_read_id: counted_to, notify: null, unread_count: 0, mention_count: 0, unread_thread_ids: [], counted_to,
});
/** As in an event: without `me`. */
const channel = (id: number, name: string, member_count = 1): Schema<"Channel"> => ({
  id, kind: "public", name, topic: "", created_by: 1, created_at: 1, archived_at: null, member_count, member_ids: null, last_message_id: null, last_message_at: null,
});

const mia = user(1, "Mia"), ben = user(2, "Ben");
const start: Boot = {
  me: { user: mia, notify: "mentions" },
  workspace: { name: "Test", general_id: 1, created_at: 1 },
  users: [mia],
  channels: [{ ...channel(1, "general"), me: place(1, 5) }],
  active_user_ids: [], seq: 5, version: "1.0.0", max_message: 8000, max_upload: 1,
};
const info = { name: "Test", version: "1.0.0", needs_setup: false, min_password: 10 };

/** What the cache holds after these events. */
function after(...events: Event[]) {
  const qc = new QueryClient();
  qc.setQueryData<Boot>(BOOT, start);
  qc.setQueryData(INFO, info);
  for (const event of events) applyEvent(qc, event);
  return { boot: qc.getQueryData<Boot>(BOOT)!, info: qc.getQueryData(INFO) };
}

const direct: Schema<"Channel"> = { ...channel(3, "", 2), kind: "dm", name: null, member_ids: [1, 2] };
const workspace = { ...start.workspace, name: "Harbour Bikes" };
const joined = (channel: Schema<"Channel">, user_id: number): Event => ({ seq: 6, at: 1, type: "member.joined", data: { channel, user_id, by_id: user_id } });
const left = (channel: Schema<"Channel">, user_id: number): Event => ({ seq: 6, at: 1, type: "member.left", data: { channel, user_id, by_id: user_id } });
const changed = (type: "channel.updated" | "channel.archived" | "channel.unarchived", channel: Schema<"Channel">): Event => ({ seq: 6, at: 1, type, data: { channel } });
const read = (membership: Schema<"Membership">): Event => ({ seq: 7, at: 1, type: "read.updated", data: { membership } });

const EVENTS: Record<string, { event: Event; boot: Partial<Boot> }> = {
  "a workspace with a new name": { event: { seq: 6, at: 1, type: "workspace.updated", data: { workspace } }, boot: { workspace } },
  "a new person": { event: { seq: 6, at: 1, type: "user.created", data: { user: ben } }, boot: { users: [mia, ben] } },
  "a channel that somebody made": { event: { seq: 6, at: 1, type: "channel.created", data: { channel: channel(2, "random") } }, boot: {} },
  "somebody who joins my channel": { event: joined(channel(1, "general", 2), 2), boot: { channels: [{ ...channel(1, "general", 2), me: place(1, 5) }] } },
  "somebody who joins another one": { event: joined(channel(2, "random", 2), 2), boot: {} },
  "me, joining": { event: joined(channel(2, "random", 2), 1), boot: { channels: [...start.channels, channel(2, "random", 2)] } },
  "my channel, with another name": { event: changed("channel.updated", channel(1, "lobby")), boot: { channels: [{ ...channel(1, "lobby"), me: place(1, 5) }] } },
  "my channel, archived": { event: changed("channel.archived", { ...channel(1, "general"), archived_at: 9 }), boot: { channels: [{ ...channel(1, "general"), archived_at: 9, me: place(1, 5) }] } },
  "my channel, brought back": { event: changed("channel.unarchived", channel(1, "general", 3)), boot: { channels: [{ ...channel(1, "general", 3), me: place(1, 5) }] } },
  "another channel, with another name": { event: changed("channel.updated", channel(2, "plans")), boot: {} },
  "somebody who leaves my channel": { event: left(channel(1, "general", 0), 2), boot: { channels: [{ ...channel(1, "general", 0), me: place(1, 5) }] } },
  "me, leaving a public one": { event: left(channel(1, "general", 0), 1), boot: { channels: [{ ...channel(1, "general", 0), me: null }] } },
  "me, leaving a private one": { event: left({ ...channel(1, "general", 0), kind: "private" }, 1), boot: { channels: [] } },
  "me, leaving one that I do not know": { event: left(channel(2, "plans"), 1), boot: {} },
  "my place in a channel": { event: read(place(1, 9)), boot: { channels: [{ ...channel(1, "general"), me: place(1, 9) }] } },
  "my place, overtaken by a newer one": { event: read(place(1, 4)), boot: {} },
  "somebody with another name": { event: { seq: 6, at: 1, type: "user.updated", data: { user: { ...mia, name: "Mia L." } } }, boot: { users: [{ ...mia, name: "Mia L." }], me: { ...start.me, user: { ...mia, name: "Mia L." } } } },
  "somebody who is deactivated": { event: { seq: 6, at: 1, type: "user.deactivated", data: { user: { ...ben, deactivated_at: 9 } } }, boot: { users: [mia, { ...ben, deactivated_at: 9 }] } },
  "who is here": { event: { at: 1, type: "presence", data: { active_user_ids: [1, 2] } }, boot: { active_user_ids: [1, 2] } },
  "a direct message with me": { event: { seq: 6, at: 1, type: "channel.created", data: { channel: direct } }, boot: { channels: [...start.channels, direct] } },
  "my own level": { event: { seq: 6, at: 1, type: "notify.updated", data: { notify: "all", membership: null } }, boot: { me: { ...start.me, notify: "all" } } },
  "my level in a channel, with old counts": {
    event: { seq: 6, at: 1, type: "notify.updated", data: { notify: "mentions", membership: { ...place(1, 4), unread_count: 3, notify: "none" } } },
    boot: { channels: [{ ...channel(1, "general"), me: { ...place(1, 5), notify: "none" } }] },
  },
  "a type that nobody knows": { event: { seq: 6, at: 1, type: "moon.landed", data: {} } as unknown as Event, boot: {} },
};

test.each(Object.entries(EVENTS))("%s, once and twice", (_, { event, boot }) => {
  expect(after(event).boot).toEqual({ ...start, ...boot });
  expect(after(event, event)).toEqual(after(event));
});

test("a channel is mine with its place once both events are there", () => {
  const { boot } = after(joined(channel(2, "random", 2), 1), read(place(2)));
  expect(boot.channels[1]).toEqual({ ...channel(2, "random", 2), me: place(2) });
});

test("what I do myself shows the same by the answer and by the event, in either order", () => {
  const answer = { ...channel(2, "plans"), me: place(2) }, events = [joined(channel(2, "plans"), 1), read(place(2))];
  const qc = new QueryClient();
  qc.setQueryData<Boot>(BOOT, start);
  const plans = () => qc.getQueryData<Boot>(BOOT)!.channels[1];
  putChannel(qc, answer);
  expect(plans()).toEqual(answer);
  for (const event of events) applyEvent(qc, event);
  expect(plans()).toEqual(answer);
  putChannel(qc, answer);
  expect(plans()).toEqual(answer);
});

test("an answer that was read before a message does not take it back", () => {
  const qc = new QueryClient(), answer = { ...channel(1, "general"), me: place(1, 5), last_message_id: 5, last_message_at: 50 };
  qc.setQueryData<Boot>(BOOT, start);
  const last = () => { const { name, last_message_id, last_message_at } = qc.getQueryData<Boot>(BOOT)!.channels[0]!; return [name, last_message_id, last_message_at]; };
  putChannel(qc, answer);
  expect(last()).toEqual(["general", 5, 50]);
  applyEvent(qc, { seq: 6, at: 1, type: "message.created", data: { message: { id: 6, channel_id: 1, thread_id: null, created_at: 60 }, thread: null } } as Event);
  putChannel(qc, { ...answer, name: "lobby" });
  expect(last()).toEqual(["lobby", 6, 60]);
  putChannel(qc, { ...answer, last_message_id: 7, last_message_at: 70 });
  expect(last()).toEqual(["general", 7, 70]);
});

test("the pages for everybody have the new name too", () => {
  expect(after(EVENTS["a workspace with a new name"]!.event).info).toEqual({ ...info, name: "Harbour Bikes" });
});

test("who joins a channel has the list of its people read again, and no other list", () => {
  const qc = new QueryClient(), lists = [[...MEMBERS, 1], [...MEMBERS, 2]];
  for (const list of lists) qc.setQueryData(list, { items: [] });
  applyEvent(qc, EVENTS["a new person"]!.event);
  const old = () => lists.map((list) => qc.getQueryState(list)?.isInvalidated);
  expect(old()).toEqual([false, false]);
  applyEvent(qc, EVENTS["somebody who joins my channel"]!.event);
  expect(old()).toEqual([true, false]);
  applyEvent(qc, left(channel(2, "random"), 2));
  expect(old()).toEqual([true, true]);
});

test("the list of all channels is read again when one of them changes", () => {
  for (const [name, again] of [["a channel that somebody made", true], ["another channel, with another name", true], ["somebody who joins my channel", true], ["a new person", false]] as const) {
    const qc = new QueryClient();
    qc.setQueryData(CHANNELS, []);
    applyEvent(qc, EVENTS[name]!.event);
    expect(qc.getQueryState(CHANNELS)?.isInvalidated, name).toBe(again);
  }
});

test("an event before anything is loaded is no fault", () => {
  const qc = new QueryClient();
  applyEvent(qc, EVENTS["a workspace with a new name"]!.event);
  expect([qc.getQueryData(BOOT), qc.getQueryData(INFO)]).toEqual([undefined, undefined]);
});

test("tries come further apart, and never all at the same time", () => {
  expect([0, 1, 2, 3, 4, 5, 20].map((tries) => backoff(tries, () => 1))).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]);
  expect(backoff(0, () => 0)).toBe(500);
});

const said = (id: number, more: Partial<Schema<"Message">> = {}) => ({
  seq: id, at: 1, type: "message.created", data: { message: { id, channel_id: 1, user_id: 2, thread_id: null, created_at: id, deleted_at: null, notifies: [], ...more }, thread: null },
}) as unknown as Event;
const counts = ({ channels }: Boot) => { const me = channels[0]!.me!; return [me.unread_count, me.mention_count, me.unread_thread_ids, me.counted_to]; };

test("a message counts by who it is from and who it is for", () => {
  expect(counts(after(said(6)).boot)).toEqual([1, 0, [], 6]);
  expect(counts(after(said(6), said(6)).boot)).toEqual([1, 0, [], 6]);
  expect(counts(after(said(6, { notifies: [1] })).boot)).toEqual([1, 1, [], 6]);
  expect(counts(after(said(6, { user_id: 1 })).boot)).toEqual([0, 0, [], 6]);
  expect(counts(after(said(5, { notifies: [1] })).boot)).toEqual([0, 0, [], 5]); // it was counted before
  expect(counts(after(said(6, { deleted_at: 7, notifies: [1] })).boot)).toEqual([0, 0, [], 6]);
  expect(counts(after(said(6, { thread_id: 2 })).boot)).toEqual([0, 0, [], 6]);
  expect(counts(after(said(6, { thread_id: 2, notifies: [1] }), said(7, { thread_id: 2, notifies: [1] })).boot)).toEqual([0, 2, [2], 7]);
  expect(counts(after(...Array.from({ length: 120 }, (_, i) => said(6 + i, { notifies: [1] }))).boot)).toEqual([100, 100, [], 125]);
});

test("a place that counted further wins over a message, and one that did not does not", () => {
  expect(counts(after(said(6), read(place(1, 6))).boot)).toEqual([0, 0, [], 6]);
  expect(counts(after(said(6), said(7), read(place(1, 6))).boot)).toEqual([2, 0, [], 7]);
  expect(counts(after(read(place(1, 6)), said(6)).boot)).toEqual([0, 0, [], 6]);
});

test("an edit or a deletion of what I have not read has the server count again", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", (url: string) => { asked.push(url); return Promise.resolve(Response.json({ ...channel(1, "general"), me: { ...place(1, 7), last_read_id: 5, unread_count: 1 } })); });
  const qc = new QueryClient();
  qc.setQueryData<Boot>(BOOT, start);
  applyEvent(qc, said(6, { notifies: [1] }));
  applyEvent(qc, said(7));
  applyEvent(qc, { ...said(4), type: "message.deleted" } as Event);
  await Promise.resolve();
  expect(asked).toEqual([]);
  applyEvent(qc, { ...said(6), type: "message.deleted" } as Event);
  applyEvent(qc, { ...said(6), type: "message.deleted" } as Event);
  await vi.waitFor(() => expect(counts(qc.getQueryData<Boot>(BOOT)!)).toEqual([1, 0, [], 7]));
  expect(asked).toEqual(["/api/v1/channel.show"]);
  vi.unstubAllGlobals();
});

test("who is taken out is remembered for whoever reads there, and what was written in private goes", () => {
  const qc = new QueryClient(), plans = { ...channel(2, "money"), kind: "private" as const };
  qc.setQueryData<Boot>(BOOT, start);
  qc.setQueryData(listKey(2), { items: [] });
  applyEvent(qc, joined(plans, 1));
  applyEvent(qc, { ...left(plans, 1), data: { channel: plans, user_id: 1, by_id: 2 } } as Event);
  expect([removedFrom.has(2), qc.getQueryData(listKey(2))]).toEqual([true, undefined]);
  applyEvent(qc, joined(plans, 1));
  expect(removedFrom.has(2)).toBe(false);
});
