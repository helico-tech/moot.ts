/** The events that are stored, webhooks, and the hourly clean-up. */
import type { Webhook } from "../../api/types";
import type { Tx } from "../store";

const DAY = 86_400_000;
export type EventRow = { seq: number; at: number; type: string; payload: string };
export const newestSeq = (tx: Tx) => tx.one<{ seq: number }>("SELECT ifnull(max(seq), 0) AS seq FROM events")!.seq;
export const oldestSeq = (tx: Tx) => tx.one<{ seq: number }>("SELECT ifnull(min(seq), 0) AS seq FROM events")!.seq;
/** Whether the server can still say all that came after it. */
export const inRange = (tx: Tx, since: number) => since >= oldestSeq(tx) - 1 && since <= newestSeq(tx);
export const eventsAfter = (tx: Tx, user: number, since: number, most: number) => tx.all<EventRow>(
  `SELECT seq, at, type, payload FROM events e WHERE e.seq > ?1 AND ((e.channel_id IS NULL AND e.user_id IS NULL) OR e.user_id = ?2
     OR e.channel_id IN (SELECT channel_id FROM members WHERE user_id = ?2)) ORDER BY e.seq LIMIT ?3`, since, user, most);
/** As it is on the stream. The payload is sent as it was stored. */
export const frame = ({ seq, type, at, payload }: { seq: number; type: string; at: number; payload: string }) => `{"seq":${seq},"type":"${type}","at":${at},"data":${payload}}`;

// ---- webhooks

type Row = Webhook & { secret: string | null; cursor_seq: number | null };
const WEBHOOK = "SELECT id, kind, name, channel_id, user_id, url, created_by, created_at FROM webhooks";
export const webhooks = (tx: Tx) => tx.all<Webhook>(`${WEBHOOK} ORDER BY id`);
export const webhook = (tx: Tx, id: number) => tx.one<Webhook>(`${WEBHOOK} WHERE id = ?`, id) ?? undefined;
export const outgoing = (tx: Tx, id: number) => tx.one<Row>("SELECT * FROM webhooks WHERE id = ? AND kind = 'outgoing'", id) ?? undefined;
export const incoming = (tx: Tx, hash: Uint8Array) => tx.one<{ id: number; channel_id: number; user_id: number; deactivated_at: number | null }>(
  "SELECT w.id, w.channel_id, w.user_id, u.deactivated_at FROM webhooks w JOIN users u ON u.id = w.user_id WHERE w.kind = 'incoming' AND w.hash = ?", hash) ?? undefined;
export const isHookBot = (tx: Tx, user: number) => tx.one("SELECT 1 FROM webhooks WHERE user_id = ?", user) !== null;
export const addIncoming = (tx: Tx, name: string, channel: number, user: number, hash: Uint8Array, by: number) =>
  webhook(tx, tx.add("INSERT INTO webhooks (kind, name, channel_id, user_id, hash, created_by, created_at) VALUES ('incoming', ?, ?, ?, ?, ?, ?)", name, channel, user, hash, by, tx.now))!;
export const addOutgoing = (tx: Tx, name: string, url: string, secret: string, by: number) =>
  webhook(tx, tx.add("INSERT INTO webhooks (kind, name, url, secret, cursor_seq, created_by, created_at) VALUES ('outgoing', ?, ?, ?, ?, ?, ?)", name, url, secret, newestSeq(tx), by, tx.now))!;
export const removeWebhook = (tx: Tx, id: number) => tx.run("DELETE FROM webhooks WHERE id = ?", id);
export const moveCursor = (tx: Tx, id: number, seq: number) => tx.run("UPDATE webhooks SET cursor_seq = ? WHERE id = ?", seq, id);
/** The next event that everyone on the server may see, and how far it looked. Never one that is for one person. */
export const nextPublic = (tx: Tx, since: number) => tx.one<EventRow>(
  `SELECT seq, at, type, payload FROM events e WHERE e.seq > ? AND ((e.channel_id IS NULL AND e.user_id IS NULL)
     OR e.channel_id IN (SELECT id FROM channels WHERE kind = 'public')) ORDER BY e.seq LIMIT 1`, since) ?? undefined;
export const isActiveAdmin = (tx: Tx, user: number) => tx.one("SELECT 1 FROM users WHERE id = ? AND deactivated_at IS NULL AND role <> 'member'", user) !== null;

export function sweep(tx: Tx) {
  tx.run("DELETE FROM events WHERE at < ? AND seq < (SELECT max(seq) FROM events)", tx.now - 30 * DAY);
  tx.run("DELETE FROM sessions WHERE last_used_at < ?", tx.now - 90 * DAY);
  tx.run("DELETE FROM invites WHERE kind <> 'setup' AND (expires_at < ?1 OR revoked_at < ?1 OR (uses >= max_uses AND expires_at < ?1))", tx.now - 30 * DAY);
}
export const totals = (tx: Tx) => ({
  messages: tx.one<{ n: number }>("SELECT count(*) AS n FROM messages WHERE deleted_at IS NULL")!.n, files: tx.one<{ n: number }>("SELECT count(*) AS n FROM files")!.n,
});
