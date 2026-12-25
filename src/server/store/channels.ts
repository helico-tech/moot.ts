/** Channels, direct messages, and who is in them. */
import type { Channel, Member, Membership, Notify } from "../../api/types";
import { notFound } from "../fail";
import type { Tx } from "../store";
import { idIn } from "./people";

const nothing = () => notFound("This conversation doesn’t exist, or you’re not in it.");
/** The channel that somebody means, when they can read it: it is public, or they are in it. Any other one does not exist for them, whatever their role is. */
export function readable(tx: Tx, channel: number | string, user: number): number {
  const text = typeof channel === "string" ? channel.trim().toLowerCase() : "", id = typeof channel === "number" ? channel : idIn(text);
  const found = tx.one<{ id: number }>(
    `SELECT c.id FROM channels c WHERE (c.id = ?1 OR c.name = ?2) AND (c.kind = 'public' OR EXISTS (SELECT 1 FROM members m WHERE m.channel_id = c.id AND m.user_id = ?3))`,
    id, text.replace(/^#/, "").trim(), user);
  if (!found) throw nothing();
  return found.id;
}
export function canRead(tx: Tx, channel: number, user: number) {
  try { return readable(tx, channel, user) === channel; } catch { return false; }
}

type Row = Omit<Channel, "me" | "member_ids"> & { dm_key: string | null; last_read_id?: number | null; notify?: Notify | null; unread_count?: number; mention_count?: number };
const CHANNEL = `c.id, c.kind, c.name, c.topic, c.created_by, c.created_at, c.archived_at, c.dm_key,
  (SELECT count(*) FROM members m JOIN users u ON u.id = m.user_id WHERE m.channel_id = c.id AND u.deactivated_at IS NULL) AS member_count,
  (SELECT max(id) FROM messages WHERE channel_id = c.id) AS last_message_id,
  (SELECT created_at FROM messages WHERE channel_id = c.id ORDER BY id DESC LIMIT 1) AS last_message_at`;
/** contract.md, section 6, "Unread and mention counts". */
const PLACE = `me.last_read_id, me.notify,
  (SELECT count(*) FROM (SELECT 1 FROM messages WHERE channel_id = me.channel_id AND id > me.last_read_id AND thread_id IS NULL
     AND deleted_at IS NULL AND user_id <> me.user_id LIMIT 100)) AS unread_count,
  (SELECT count(*) FROM (SELECT 1 FROM mentions WHERE user_id = me.user_id AND channel_id = me.channel_id AND message_id > me.last_read_id LIMIT 100)) AS mention_count`;

function channelOf({ dm_key, last_read_id, notify, unread_count, mention_count, ...row }: Row): Channel {
  const { id, kind, name, topic, created_by, created_at, archived_at, member_count, last_message_id, last_message_at } = row;
  return { id, kind, name, topic, created_by, created_at, archived_at, member_count, member_ids: dm_key?.split("-").map(Number) ?? null, last_message_id, last_message_at };
}
function placed(tx: Tx, row: Row, user: number): Channel {
  const channel = channelOf(row);
  if (row.last_read_id === undefined || row.last_read_id === null) return channel;
  return { ...channel, me: placeOf(tx, row, row.id, user, channel.last_message_id ?? 0) };
}
const placeOf = (tx: Tx, row: Partial<Row>, channel: number, user: number, newest: number): Membership => ({
  channel_id: channel, last_read_id: row.last_read_id!, notify: row.notify ?? null, unread_count: row.unread_count!, mention_count: row.mention_count!,
  unread_thread_ids: row.mention_count ? tx.all<{ id: number }>(
    `SELECT DISTINCT m.thread_id AS id FROM mentions n JOIN messages m ON m.id = n.message_id WHERE n.user_id = ? AND n.channel_id = ? AND n.message_id > ?
     AND m.thread_id IS NOT NULL ORDER BY m.thread_id LIMIT 100`, user, channel, row.last_read_id!).map(({ id }) => id) : [],
  counted_to: newest,
});

/** A channel as everyone in it sees it: without `me`. */
export const channel = (tx: Tx, id: number) => channelOf(tx.one<Row>(`SELECT ${CHANNEL} FROM channels c WHERE c.id = ?`, id)!);
/** As one person sees it: with their own place, when they are in it. */
export const channelFor = (tx: Tx, id: number, user: number) =>
  placed(tx, tx.one<Row>(`SELECT ${CHANNEL}, ${PLACE} FROM channels c LEFT JOIN members me ON me.channel_id = c.id AND me.user_id = ?2 WHERE c.id = ?1`, id, user)!, user);
/** The ones that somebody is in, archived ones too. */
export const channelsOf = (tx: Tx, user: number) =>
  tx.all<Row>(`SELECT ${CHANNEL}, ${PLACE} FROM members me JOIN channels c ON c.id = me.channel_id WHERE me.user_id = ? ORDER BY c.id`, user).map((row) => placed(tx, row, user));
/** The ones that somebody can read: the rule of `readable`. */
export const channels = (tx: Tx, user: number, archived: boolean, after: number, most: number) =>
  tx.all<Row>(`SELECT ${CHANNEL}, ${PLACE} FROM channels c LEFT JOIN members me ON me.channel_id = c.id AND me.user_id = ?1
     WHERE (c.kind = 'public' OR me.user_id IS NOT NULL) AND (?2 OR c.archived_at IS NULL) AND c.id > ?3 ORDER BY c.id LIMIT ?4`, user, archived ? 1 : 0, after, most).map((row) => placed(tx, row, user));
export function membership(tx: Tx, channel: number, user: number): Membership {
  const row = tx.one<Partial<Row> & { newest: number }>(`SELECT ${PLACE}, (SELECT ifnull(max(id), 0) FROM messages WHERE channel_id = me.channel_id) AS newest FROM members me WHERE me.channel_id = ? AND me.user_id = ?`, channel, user)!;
  return placeOf(tx, row, channel, user, row.newest);
}

/** What decides whether somebody can write in a channel, without the counts. */
export type Door = { kind: Channel["kind"]; name: string | null; archived: boolean; in: boolean; created_by: number };
export function door(tx: Tx, id: number, user: number): Door {
  const row = tx.one<{ kind: Channel["kind"]; name: string | null; archived_at: number | null; is_in: number; created_by: number }>(
    "SELECT kind, name, archived_at, created_by, EXISTS (SELECT 1 FROM members WHERE channel_id = ?1 AND user_id = ?2) AS is_in FROM channels WHERE id = ?1", id, user)!;
  return { kind: row.kind, name: row.name, archived: row.archived_at !== null, in: !!row.is_in, created_by: row.created_by };
}

/** Whether a channel has this name: an archived one too, and one that is not for whoever asks. */
export const isChannel = (tx: Tx, name: string) => tx.one("SELECT 1 FROM channels WHERE name = ?", name) !== null;
export const addChannel = (tx: Tx, kind: "public" | "private", name: string, topic: string, by: number) =>
  tx.add("INSERT INTO channels (kind, name, topic, created_by, created_at) VALUES (?, ?, ?, ?, ?)", kind, name, topic, by, tx.now);
export const setChannel = (tx: Tx, id: number, name: string, topic: string) => tx.run("UPDATE channels SET name = ?, topic = ? WHERE id = ?", name, topic, id);
export const setArchived = (tx: Tx, id: number, at: number | null) => tx.run("UPDATE channels SET archived_at = ? WHERE id = ?", at, id);
export const dm = (tx: Tx, key: string) => tx.one<{ id: number }>("SELECT id FROM channels WHERE dm_key = ?", key)?.id;
export const addDm = (tx: Tx, key: string, by: number) => tx.add("INSERT INTO channels (kind, dm_key, created_by, created_at) VALUES ('dm', ?, ?, ?)", key, by, tx.now);

/** They have read all that is there. */
export const addMember = (tx: Tx, channel: number, user: number) =>
  tx.run("INSERT INTO members (channel_id, user_id, joined_at, last_read_id) VALUES (?1, ?2, ?3, (SELECT ifnull(max(id), 0) FROM messages WHERE channel_id = ?1))", channel, user, tx.now);
/** Their read mark and their level go too. */
export const removeMember = (tx: Tx, channel: number, user: number) => tx.run("DELETE FROM members WHERE channel_id = ? AND user_id = ?", channel, user);
export const member = (tx: Tx, channel: number, user: number) => tx.one<Member>("SELECT user_id, joined_at FROM members WHERE channel_id = ? AND user_id = ?", channel, user);
export const members = (tx: Tx, channel: number, after: number, most: number) =>
  tx.all<Member>("SELECT m.user_id, m.joined_at FROM members m JOIN users u ON u.id = m.user_id WHERE m.channel_id = ? AND m.user_id > ? AND u.deactivated_at IS NULL ORDER BY m.user_id LIMIT ?", channel, after, most);
export const channelIdsOf = (tx: Tx, user: number) => tx.all<{ id: number }>("SELECT channel_id AS id FROM members WHERE user_id = ? ORDER BY channel_id", user).map(({ id }) => id);

/** Whether the mark moved. It only moves forward. */
export const markRead = (tx: Tx, channel: number, user: number, message: number) =>
  tx.run("UPDATE members SET last_read_id = ?3 WHERE channel_id = ?1 AND user_id = ?2 AND last_read_id < ?3", channel, user, message).changes > 0;
export const setNotify = (tx: Tx, channel: number, user: number, notify: Notify | null) =>
  tx.run("UPDATE members SET notify = ?3 WHERE channel_id = ?1 AND user_id = ?2 AND notify IS NOT ?3", channel, user, notify).changes > 0;
