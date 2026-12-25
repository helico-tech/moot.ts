/** The workspace, its people, and what they sign in with. */
import type { Invite, Me, Notify, Role, Session, Token, User, Workspace } from "../../api/types";
import { conflict, Fail, notFound } from "../fail";
import type { Tx } from "../store";
import { fileUrl } from "./files";

export const workspaceName = (tx: Tx) => tx.one<{ name: string }>("SELECT name FROM workspace")!.name || null;
export const workspace = (tx: Tx) => tx.one<Workspace>("SELECT name, general_id, created_at FROM workspace")!;
export const generalId = (tx: Tx) => tx.one<{ id: number | null }>("SELECT general_id AS id FROM workspace")!.id;
export const nameWorkspace = (tx: Tx, name: string, general = generalId(tx)) => tx.run("UPDATE workspace SET name = ?, general_id = ?", name, general);
/** For the demo, whose team is older than its database. */
export const dateWorkspace = (tx: Tx) => tx.run("UPDATE workspace SET created_at = ?", tx.now);
export const pushKey = (tx: Tx) => tx.one<{ key: Uint8Array | null }>("SELECT push_key AS key FROM workspace")!.key;
export const setPushKey = (tx: Tx, key: Uint8Array) => tx.run("UPDATE workspace SET push_key = ?", key);

type UserRow = Omit<User, "avatar_url"> & { avatar_file_id: number | null; avatar_name: string | null; notify: Notify };
const USER = `SELECT u.id, u.kind, u.handle, u.name, u.role, u.status, u.created_at, u.deactivated_at, u.avatar_file_id, u.notify, f.name AS avatar_name
  FROM users u LEFT JOIN files f ON f.id = u.avatar_file_id`;
const userOf = ({ avatar_file_id, avatar_name, notify: _, created_at, deactivated_at, ...user }: UserRow): User =>
  ({ ...user, avatar_url: avatar_file_id === null ? null : fileUrl(avatar_file_id, avatar_name!), created_at, deactivated_at });

const idIn = (text: string) => (/^\d{1,16}$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null);
export { idIn };
export const users = (tx: Tx, after = 0, most = -1) => tx.all<UserRow>(`${USER} WHERE u.id > ? ORDER BY u.id LIMIT ?`, after, most).map(userOf);
export function user(tx: Tx, who: number | string): User {
  const text = typeof who === "string" ? who.trim().toLowerCase() : "", id = typeof who === "number" ? who : idIn(text);
  const row = tx.one<UserRow>(`${USER} WHERE u.id = ? OR u.handle = ?`, id, text.replace(/^@/, ""));
  if (!row) throw notFound("That person doesn’t exist.");
  return userOf(row);
}
export function me(tx: Tx, id: number): Me {
  const row = tx.one<UserRow>(`${USER} WHERE u.id = ?`, id)!;
  return { user: userOf(row), notify: row.notify };
}
export const hasUsers = (tx: Tx) => tx.one("SELECT 1 FROM users LIMIT 1") !== null;
export const isTaken = (tx: Tx, handle: string) => tx.one("SELECT 1 FROM users WHERE handle = ?", handle) !== null;
export const isDeactivated = (tx: Tx, id: number) => tx.one("SELECT 1 FROM users WHERE id = ? AND deactivated_at IS NOT NULL", id) !== null;
export const activeOwners = (tx: Tx) => tx.one<{ n: number }>("SELECT count(*) AS n FROM users WHERE role = 'owner' AND deactivated_at IS NULL")!.n;

type NewUser = { kind: "human" | "bot"; handle: string; name: string; role?: Role; password?: string };
export function addUser(tx: Tx, { kind, handle, name, role = "member", password }: NewUser) {
  if (isTaken(tx, handle)) throw conflict("That handle is taken.").at("handle");
  return tx.add("INSERT INTO users (kind, handle, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)", kind, handle, name, role, password ?? null, tx.now);
}
export const setProfile = (tx: Tx, id: number, { name, handle, status, avatar, notify }: { name: string; handle: string; status: string; avatar: number | null; notify: Notify }) =>
  tx.run("UPDATE users SET name = ?, handle = ?, status = ?, avatar_file_id = ?, notify = ? WHERE id = ?", name, handle, status, avatar, notify, id);
export const avatarOf = (tx: Tx, id: number) => tx.one<{ id: number | null }>("SELECT avatar_file_id AS id FROM users WHERE id = ?", id)!.id;
export const setRole = (tx: Tx, id: number, role: Role) => tx.run("UPDATE users SET role = ? WHERE id = ?", role, id);
export const setDeactivated = (tx: Tx, id: number, at: number | null) => tx.run("UPDATE users SET deactivated_at = ? WHERE id = ?", at, id);

// ---- signing in

export type Lock = { id: number; password_hash: string; deactivated_at: number | null };
export const lockOf = (tx: Tx, handle: string) => tx.one<Lock>("SELECT id, password_hash, deactivated_at FROM users WHERE handle = ? AND password_hash IS NOT NULL", handle);
export const lockById = (tx: Tx, id: number) => tx.one<Lock>("SELECT id, password_hash, deactivated_at FROM users WHERE id = ? AND password_hash IS NOT NULL", id);
export const stillFits = (tx: Tx, lock: Lock) => tx.one("SELECT 1 FROM users WHERE id = ? AND password_hash = ? AND deactivated_at IS NULL", lock.id, lock.password_hash) !== null;
export const setPassword = (tx: Tx, id: number, hash: string) => tx.run("UPDATE users SET password_hash = ? WHERE id = ?", hash, id);

export type Caller = { id: number; role: Role; kind: "human" | "bot"; key: { kind: "session" | "token"; id: number }; used_at: number | null };
type Found = { id: number; role: Role; kind: "human" | "bot"; key: number; used_at: number | null };
const SESSION_LIFE = 90 * 86_400_000;
const callerOf = (row: Found | null, kind: "session" | "token"): Caller | undefined => row ? { id: row.id, role: row.role, kind: row.kind, key: { kind, id: row.key }, used_at: row.used_at } : undefined;
export const sessionCaller = (tx: Tx, hash: Uint8Array) => callerOf(tx.one<Found>(
  `SELECT u.id, u.role, u.kind, s.id AS key, s.last_used_at AS used_at FROM sessions s JOIN users u ON u.id = s.user_id
   WHERE s.hash = ? AND s.last_used_at > ? AND u.deactivated_at IS NULL`, hash, tx.now - SESSION_LIFE), "session");
/** A bot's token works for as long as its maker is an active admin. */
export const tokenCaller = (tx: Tx, hash: Uint8Array) => callerOf(tx.one<Found>(
  `SELECT u.id, u.role, u.kind, t.id AS key, t.last_used_at AS used_at FROM tokens t JOIN users u ON u.id = t.user_id JOIN users by ON by.id = t.created_by
   WHERE t.hash = ? AND u.deactivated_at IS NULL AND (t.created_by = t.user_id OR (by.deactivated_at IS NULL AND by.role <> 'member'))`, hash), "token");
/** Whether it was this call that noted the use. */
export const useKey = (tx: Tx, { kind, id }: Caller["key"], before: number) =>
  tx.run(`UPDATE ${kind === "session" ? "sessions" : "tokens"} SET last_used_at = ? WHERE id = ? AND ifnull(last_used_at, 0) <= ?`, tx.now, id, before).changes > 0;

export function addSession(tx: Tx, user: number, hash: Uint8Array, agent: string) {
  tx.run("INSERT INTO sessions (user_id, hash, user_agent, created_at, last_used_at) VALUES (?, ?, ?, ?, ?)", user, hash, agent, tx.now, tx.now);
  const ended = tx.run(`DELETE FROM sessions WHERE user_id = ? AND id NOT IN (SELECT id FROM sessions WHERE user_id = ? ORDER BY last_used_at DESC, id DESC LIMIT 50)`, user, user).changes;
  if (ended) tx.checks.add(user);
}
export const sessions = (tx: Tx, user: number, current: number | undefined) =>
  tx.all<Omit<Session, "current">>("SELECT id, user_agent, created_at, last_used_at FROM sessions WHERE user_id = ? AND last_used_at > ? ORDER BY last_used_at DESC, id DESC", user, tx.now - SESSION_LIFE)
    .map((session) => ({ ...session, current: session.id === current }));
export function endSession(tx: Tx, user: number, id: number) {
  if (!tx.run("DELETE FROM sessions WHERE id = ? AND user_id = ?", id, user).changes) throw notFound("That session doesn’t exist.");
  tx.checks.add(user);
}
/** All but one. */
export function endSessions(tx: Tx, user: number, but = 0) {
  tx.run("DELETE FROM sessions WHERE user_id = ? AND id <> ?", user, but);
  tx.checks.add(user);
}

const TOKEN = "SELECT id, user_id, name, created_by, created_at, last_used_at FROM tokens";
export const tokens = (tx: Tx, user: number) => tx.all<Token>(`${TOKEN} WHERE user_id = ? ORDER BY id`, user);
export const token = (tx: Tx, id: number) => tx.one<Token>(`${TOKEN} WHERE id = ?`, id);
export function addToken(tx: Tx, user: number, name: string, hash: Uint8Array, by: number) {
  if (tokens(tx, user).length >= 50) throw conflict("There are already 50 tokens. Revoke one first.");
  return token(tx, tx.add("INSERT INTO tokens (user_id, name, hash, created_by, created_at) VALUES (?, ?, ?, ?, ?)", user, name, hash, by, tx.now))!;
}
export function endToken(tx: Tx, { id, user_id }: Token) {
  tx.run("DELETE FROM tokens WHERE id = ?", id);
  tx.checks.add(user_id);
}
export function endTokensOf(tx: Tx, user: number) {
  tx.run("DELETE FROM tokens WHERE user_id = ?", user);
  tx.checks.add(user);
}
/** For whoever is no longer an admin: the tokens they made for bots, and the reset links. */
export function endPowers(tx: Tx, user: number) {
  for (const { user_id } of tx.all<{ user_id: number }>("DELETE FROM tokens WHERE created_by = ? AND user_id <> ? RETURNING user_id", user, user)) tx.checks.add(user_id);
  tx.run("UPDATE invites SET revoked_at = ? WHERE kind = 'reset' AND created_by = ? AND revoked_at IS NULL", tx.now, user);
}

// ---- links

export type Link = { id: number; user_id: number | null; created_by: number | null; expires_at: number; max_uses: number; uses: number; revoked_at: number | null };
export const isSetupLink = (tx: Tx, hash: Uint8Array) => tx.one("SELECT 1 FROM invites WHERE kind = 'setup' AND hash = ?", hash) !== null;
export const removeSetupLinks = (tx: Tx) => tx.run("DELETE FROM invites WHERE kind = 'setup'");
export function addSetupLink(tx: Tx, hash: Uint8Array) {
  removeSetupLinks(tx);
  tx.run("INSERT INTO invites (kind, hash, created_at) VALUES ('setup', ?, ?)", hash, tx.now);
}
const INVITE = "SELECT id, created_by, created_at, expires_at, max_uses, uses FROM invites";
/** The ones that still work, newest first. */
export const openInvites = (tx: Tx, of: number | undefined) =>
  tx.all<Invite>(`${INVITE} WHERE kind = 'invite' AND revoked_at IS NULL AND uses < max_uses AND expires_at > ? AND (?2 IS NULL OR created_by = ?2) ORDER BY id DESC`, tx.now, of ?? null);
export const addInvite = (tx: Tx, hash: Uint8Array, by: number, expires: number, uses: number) =>
  tx.one<Invite>(`${INVITE} WHERE id = ?`, tx.add("INSERT INTO invites (kind, hash, created_by, created_at, expires_at, max_uses) VALUES ('invite', ?, ?, ?, ?, ?)", hash, by, tx.now, expires, uses))!;
export function revokeInvite(tx: Tx, id: number, of: number | undefined) {
  if (!tx.one("SELECT 1 FROM invites WHERE id = ?1 AND kind = 'invite' AND (?2 IS NULL OR created_by = ?2)", id, of ?? null)) throw notFound("That invite doesn’t exist.");
  tx.run("UPDATE invites SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL AND uses < max_uses AND expires_at > ?", tx.now, id, tx.now);
}
/** One that has expired stays expired: its page says how it ended. */
export const revokeInvitesBy = (tx: Tx, user: number) =>
  tx.run("UPDATE invites SET revoked_at = ?1 WHERE created_by = ?2 AND kind <> 'setup' AND revoked_at IS NULL AND uses < max_uses AND expires_at > ?1", tx.now, user);
export const revokeResetsFor = (tx: Tx, user: number) => tx.run("UPDATE invites SET revoked_at = ? WHERE kind = 'reset' AND user_id = ? AND revoked_at IS NULL", tx.now, user);
export function addReset(tx: Tx, hash: Uint8Array, user: number, by: number | null) {
  revokeResetsFor(tx, user);
  const expires = tx.now + 86_400_000;
  tx.run("INSERT INTO invites (kind, hash, user_id, created_by, created_at, expires_at) VALUES ('reset', ?, ?, ?, ?, ?)", hash, user, by, tx.now, expires);
  return expires;
}
/** The link behind a token, when it works. */
export function link(tx: Tx, kind: "invite" | "reset", hash: Uint8Array): Link {
  const found = tx.one<Link>("SELECT id, user_id, created_by, expires_at, max_uses, uses, revoked_at FROM invites WHERE kind = ? AND hash = ?", kind, hash);
  if (!found) throw notFound(kind === "invite" ? "This invite link doesn’t work." : "This reset link doesn’t work.");
  const why = found.uses >= found.max_uses ? "This invite was already used." : found.revoked_at !== null ? "This invite was cancelled." : found.expires_at <= tx.now ? "This invite has expired." : undefined;
  if (why) throw new Fail("gone", kind === "invite" ? why : "This link has ended.");
  return found;
}
export const countUse = (tx: Tx, id: number) => tx.run("UPDATE invites SET uses = uses + 1 WHERE id = ?", id);

// ---- Web Push

export type Subscription = { id: number; endpoint: string; p256dh: string; auth: string };
export const subscriptions = (tx: Tx, user: number) => tx.all<Subscription>("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?", user);
export function addSubscription(tx: Tx, user: number, session: number, { endpoint, p256dh, auth }: Omit<Subscription, "id">) {
  removeSubscription(tx, endpoint); // it is now the newest, so it is not the one to go below
  tx.run("INSERT INTO push_subscriptions (user_id, session_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)", user, session, endpoint, p256dh, auth, tx.now);
  tx.run("DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 20)", user, user);
}
export const removeSubscription = (tx: Tx, endpoint: string, user?: number) => tx.run("DELETE FROM push_subscriptions WHERE endpoint = ?1 AND (?2 IS NULL OR user_id = ?2)", endpoint, user ?? null);
export const removeSubscriptionsOf = (tx: Tx, user: number) => tx.run("DELETE FROM push_subscriptions WHERE user_id = ?", user);
