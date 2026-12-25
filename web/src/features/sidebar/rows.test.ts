import { expect, test } from "bun:test";
import type { Boot } from "@/api/events";
import type { Channel } from "@/features/conversation/channels";
import { directs, folded, look, neighbour, pills } from "./rows";

const place = (id: number, unread_count = 0, mention_count = 0, notify: "all" | "mentions" | "none" | null = null) =>
  ({ channel_id: id, last_read_id: 0, notify, unread_count, mention_count, unread_thread_ids: [], counted_to: 0 });
const channel = (id: number, more: Partial<Channel> = {}): Channel => ({
  id, kind: "public", name: `c${id}`, topic: "", created_by: 1, created_at: id, archived_at: null, member_count: 2, member_ids: null, last_message_id: id, last_message_at: id, me: place(id), ...more,
});
const direct = (id: number, more: Partial<Channel> = {}) => channel(id, { kind: "dm", name: null, member_ids: [1, 2], ...more });
const boot = (channels: Channel[], notify: "mentions" | "none" = "mentions") => ({ channels, me: { user: { id: 1 }, notify }, users: [], active_user_ids: [] }) as unknown as Boot;

test("bold for what is new, a pill for what is for you, and neither when it is quiet", () => {
  const all = boot([]);
  expect(look(channel(1), all)).toEqual({ state: "read", count: 0 });
  expect(look(channel(1, { me: place(1, 3) }), all)).toEqual({ state: "unread", count: 0 });
  expect(look(channel(1, { me: place(1, 0, 2) }), all)).toEqual({ state: "unread", count: 2 }); // replies in threads alone
  expect(look(channel(1, { me: place(1, 3, 2, "none") }), all)).toEqual({ state: "quiet", count: 0 });
  expect(look(channel(1, { me: place(1, 3, 2) }), boot([], "none"))).toEqual({ state: "quiet", count: 0 });
  expect(look(channel(1, { me: place(1, 3, 2, "all") }), boot([], "none"))).toEqual({ state: "unread", count: 2 });
});

test("direct messages: the newest first, and none that somebody else has opened and not written in", () => {
  const never = { last_message_id: null, last_message_at: null };
  const all = boot([direct(3), direct(9), direct(5, { ...never, created_by: 2 }), direct(7, never), channel(8), direct(4, { me: null })]);
  expect(directs(all).map(({ id }) => id)).toEqual([9, 7, 3]);
  expect(directs(all, 5).map(({ id }) => id)).toEqual([9, 7, 5, 3]);
});

test("the first 15 show, and what is new or open", () => {
  const all = boot(Array.from({ length: 20 }, (_, i) => direct(20 - i, i === 18 ? { me: place(2, 1, 1) } : {})));
  expect(folded(directs(all), all, 1).map(({ id }) => id)).toEqual([...Array.from({ length: 15 }, (_, i) => 20 - i), 2, 1]);
});

test("up and down go through the list and stop at its ends", () => {
  const all = boot([channel(2), channel(1, { me: place(1, 1) }), direct(3, { me: place(3, 1, 1) }), channel(4, { archived_at: 1 }), channel(5, { me: place(5, 9, 9, "none") })]);
  const to = (open: number | undefined, step: 1 | -1, unread = false) => neighbour(all, open, step, unread)?.id;
  expect([to(1, 1), to(2, 1), to(5, 1), to(3, 1)]).toEqual([2, 5, 3, undefined]);
  expect([to(1, -1), to(undefined, 1), to(undefined, -1)]).toEqual([undefined, 1, 3]);
  expect([to(1, 1, true), to(3, -1, true), to(3, 1, true)]).toEqual([3, 1, undefined]);
  expect([pills(all), pills(all, 3)]).toEqual([1, 0]);
});
