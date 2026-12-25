/** Messages, threads, reactions, who a message is for, and search. */
import type { File, Message, MessagePage, Notify, Reaction, ThreadState } from "../../api/types";
import type { Tx } from "../store";
import { mentioned } from "../text";
import { type FileRow, fileOf } from "./files";

type Row = Omit<Message, "files" | "reactions" | "mentions" | "notifies" | "reply_user_ids">;
const MESSAGE = "m.id, m.channel_id, m.user_id, m.text, m.thread_id, m.nonce, m.created_at, m.edited_at, m.deleted_at, m.reply_count, m.last_reply_at";
/** A deleted one still shows when it has replies. */
const SHOWN = "(m.deleted_at IS NULL OR m.reply_count > 0)";

const group = <T extends { message_id: number }>(rows: T[]) => Map.groupBy(rows, (row) => row.message_id);
const repliers = (tx: Tx, root: number) =>
  tx.all<{ id: number }>("SELECT user_id AS id FROM messages WHERE thread_id = ? AND deleted_at IS NULL GROUP BY user_id ORDER BY max(id) DESC LIMIT 3", root).map(({ id }) => id);

/** With all that belongs to them. */
function whole(tx: Tx, rows: Row[]): Message[] {
  if (!rows.length) return [];
  const ids = JSON.stringify(rows.map(({ id }) => id)), IN = "message_id IN (SELECT value FROM json_each(?))";
  const files = group(tx.all<FileRow & { message_id: number }>(`SELECT * FROM files WHERE ${IN} ORDER BY id`, ids));
  const reactions = group(tx.all<{ message_id: number; user_id: number; emoji: string }>(`SELECT message_id, user_id, emoji FROM reactions WHERE ${IN} ORDER BY created_at, user_id`, ids));
  const mentions = group(tx.all<{ message_id: number; user_id: number; reason: Reason }>(`SELECT message_id, user_id, reason FROM mentions WHERE ${IN} ORDER BY user_id`, ids));
  return rows.map((row) => {
    const faces = new Map<string, number[]>();
    for (const { emoji, user_id } of reactions.get(row.id) ?? []) faces.set(emoji, [...(faces.get(emoji) ?? []), user_id]);
    const forWhom = mentions.get(row.id) ?? [];
    return {
      ...row,
      reply_user_ids: row.reply_count ? repliers(tx, row.id) : [],
      files: (files.get(row.id) ?? []).map(fileOf) satisfies File[],
      reactions: [...faces].map(([emoji, user_ids]) => ({ emoji, user_ids })) satisfies Reaction[],
      mentions: forWhom.filter(({ reason }) => reason === "user" || reason === "channel").map(({ user_id }) => user_id),
      notifies: forWhom.map(({ user_id }) => user_id),
    };
  });
}
const one = (tx: Tx, where: string, ...args: (string | number)[]) => {
  const row = tx.one<Row>(`SELECT ${MESSAGE} FROM messages m WHERE ${where}`, ...args);
  return row ? whole(tx, [row])[0]! : undefined;
};
export const message = (tx: Tx, id: number) => one(tx, "m.id = ?", id)!;
/** When it still shows. */
export const shownMessage = (tx: Tx, id: number) => one(tx, `m.id = ? AND ${SHOWN}`, id);
export const messageWithNonce = (tx: Tx, user: number, nonce: string) => one(tx, "m.user_id = ? AND m.nonce = ?", user, nonce);
export const channelOfMessage = (tx: Tx, id: number) => tx.one<{ id: number }>("SELECT channel_id AS id FROM messages WHERE id = ?", id)?.id;
export const newestIn = (tx: Tx, channel: number) => tx.one<{ id: number }>("SELECT ifnull(max(id), 0) AS id FROM messages WHERE channel_id = ?", channel)!.id;

export type Part = { before: number } | { after: number } | { around: number } | undefined;
/** contract.md, section 6, "message.list". The id is a place; there need not be a message. */
export function messages(tx: Tx, channel: number, root: number | undefined, part: Part, limit: number): MessagePage {
  const [place, older, newer] = !part ? [Number.MAX_SAFE_INTEGER, limit, 0]
    : "before" in part ? [part.before - 1, limit, 0] : "after" in part ? [part.after, 0, limit] : [part.around, Math.ceil(limit / 2), Math.floor(limit / 2)];
  const from = root === undefined ? `FROM messages m WHERE m.channel_id = ?1 AND m.thread_id IS NULL AND ${SHOWN}` : "FROM messages m WHERE m.thread_id = ?1 AND m.deleted_at IS NULL";
  const of = root ?? channel, read = (sql: string, count: number) => (count ? tx.all<Row>(`SELECT ${MESSAGE} ${from} ${sql} LIMIT ?3`, of, place, count) : []);
  const rows = [...read("AND m.id <= ?2 ORDER BY m.id DESC", older).reverse(), ...read("AND m.id > ?2 ORDER BY m.id", newer)];
  const thereIs = (sql: string, id: number) => tx.one(`SELECT 1 ${from} ${sql} LIMIT 1`, of, id) !== null;
  const has_older = rows.length ? thereIs("AND m.id < ?2", rows[0]!.id) : thereIs("AND m.id <= ?2", place);
  const has_newer = thereIs("AND m.id > ?2", rows.at(-1)?.id ?? place);
  return { items: whole(tx, rows), count: rows.length, limit, truncated: has_older || has_newer, has_older, has_newer, root: root === undefined ? null : message(tx, root) };
}

export const addMessage = (tx: Tx, channel: number, user: number, text: string, thread: number | null, nonce: string | null) =>
  tx.add("INSERT INTO messages (channel_id, user_id, text, thread_id, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?)", channel, user, text, thread, nonce, tx.now);
export const setText = (tx: Tx, id: number, text: string) => tx.run("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?", text, tx.now, id);
/** Its text, its reactions and whom it was for go. Its files are for whoever calls this. */
export function erase(tx: Tx, id: number) {
  tx.run("UPDATE messages SET text = '', deleted_at = ? WHERE id = ?", tx.now, id);
  tx.run("DELETE FROM reactions WHERE message_id = ?", id);
  tx.run("DELETE FROM mentions WHERE message_id = ?", id);
}
/** Counts the replies again. */
export const countReplies = (tx: Tx, root: number) => tx.run(
  `UPDATE messages SET (reply_count, last_reply_at) = (SELECT count(*), max(created_at) FROM messages WHERE thread_id = ?1 AND deleted_at IS NULL) WHERE id = ?1`, root);
export const thread = (tx: Tx, root: number): ThreadState =>
  ({ ...tx.one<Omit<ThreadState, "reply_user_ids">>("SELECT id, reply_count, last_reply_at FROM messages WHERE id = ?", root)!, reply_user_ids: repliers(tx, root) });
/** Old text does not linger in the events: contract.md, section 5. */
export const rewriteEvents = (tx: Tx, message: Message) => tx.run("UPDATE events SET payload = json_set(payload, '$.message', json(?)) WHERE message_id = ?", JSON.stringify(message), message.id);

// ---- who it is for

type Reason = "user" | "channel" | "dm" | "thread";
type Person = { id: number; handle: string; kind: "human" | "bot"; level: Notify };
/** contract.md, section 6, "Who a message is for". Writes it down again, and says it with what a push needs. */
export function address(tx: Tx, { id, channel_id, user_id, text, thread_id }: Pick<Message, "id" | "channel_id" | "user_id" | "text" | "thread_id">, isDm: boolean) {
  const named = mentioned(text);
  tx.run("DELETE FROM mentions WHERE message_id = ?", id); // first: whom only the old text of a reply names has no part in its thread
  const inThread = new Set(thread_id === null ? [] : tx.all<{ id: number }>(
    `SELECT user_id AS id FROM messages WHERE id = ?1 UNION SELECT user_id FROM messages WHERE thread_id = ?1 AND deleted_at IS NULL
     UNION SELECT user_id FROM mentions WHERE reason = 'user' AND message_id IN (SELECT id FROM messages WHERE id = ?1 OR thread_id = ?1)`, thread_id).map(({ id }) => id));
  const people = tx.all<Person>(`SELECT u.id, u.handle, u.kind, ifnull(m.notify, u.notify) AS level FROM members m JOIN users u ON u.id = m.user_id
    WHERE m.channel_id = ? AND u.deactivated_at IS NULL AND u.id <> ? ORDER BY u.id`, channel_id, user_id);
  const notified: number[] = [];
  for (const person of people) {
    const reason: Reason | undefined = named.has(person.handle) ? "user" : !isDm && person.kind === "human" && named.has("channel") ? "channel" : isDm ? "dm" : inThread.has(person.id) ? "thread" : undefined;
    if (reason) tx.run("INSERT INTO mentions (user_id, channel_id, message_id, reason) VALUES (?, ?, ?, ?)", person.id, channel_id, id, reason);
    if (person.kind === "human" && person.level !== "none" && (reason || (person.level === "all" && thread_id === null))) notified.push(person.id);
  }
  return notified;
}

// ---- reactions

export const emojiOn = (tx: Tx, message: number) => tx.all<{ emoji: string }>("SELECT DISTINCT emoji FROM reactions WHERE message_id = ?", message).map(({ emoji }) => emoji);
/** Whether it was not there. The time is one later than the last, so the order stays that in which they came. */
export const react = (tx: Tx, message: number, user: number, emoji: string) => tx.run(
  `INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?1, ?2, ?3, max(?4, (SELECT ifnull(max(created_at), 0) + 1 FROM reactions WHERE message_id = ?1)))
   ON CONFLICT DO NOTHING`, message, user, emoji, tx.now).changes > 0;
export const unreact = (tx: Tx, message: number, user: number, emoji: string) => tx.run("DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?", message, user, emoji).changes > 0;

// ---- search

type Search = { query: string; user: number; channel: number | undefined; author: number | undefined; from: number | undefined; to: number | undefined; before: number; most: number };
/** Newest first. `query` is what `text.search` makes. */
export const search = (tx: Tx, { query, user, channel, author, from, to, before, most }: Search) => whole(tx, tx.all<Row>(
  `SELECT ${MESSAGE} FROM messages_fts f CROSS JOIN messages m ON m.id = f.rowid CROSS JOIN channels c ON c.id = m.channel_id
   WHERE messages_fts MATCH ?1 AND f.rowid < ?2 AND m.deleted_at IS NULL
     AND (c.kind = 'public' OR EXISTS (SELECT 1 FROM members WHERE channel_id = c.id AND user_id = ?3))
     AND (?4 IS NULL OR m.channel_id = ?4) AND (?5 IS NULL OR m.user_id = ?5) AND (?6 IS NULL OR m.created_at >= ?6) AND (?7 IS NULL OR m.created_at < ?7)
   ORDER BY f.rowid DESC LIMIT ?8`, query, before, user, channel ?? null, author ?? null, from ?? null, to ?? null, most));
