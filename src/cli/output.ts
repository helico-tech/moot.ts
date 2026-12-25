/** What the commands print: tables and lines for people, one compact line for programs. */
import { writeSync } from "node:fs";
import type { Op } from "../api/ops";
import type { Json } from "../api/schema";
import type { Boot, EventPage, List, Message, MessagePage } from "../api/types";

/** Writes all of it before it returns. A reader that is gone, as in `moot log plans | head -1`, is a normal end. */
function write(fd: 1 | 2, text: string) {
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length;) {
    try { at += writeSync(fd, bytes, at); } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      if (code === "EAGAIN") Bun.sleepSync(1);
      else if (code === "EPIPE") process.exit(0);
      else throw e;
    }
  }
}
export const print = (text: string) => { if (text) write(1, `${text}\n`); };
/** For the person, not for the program that reads stdout. */
export const say = (text: string) => write(2, `${text}\n`);

// Control characters, and those that turn the direction of what follows. Line breaks and tabs are looked at by themselves.
const ACTS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
/** Text of others as it may go to a terminal: what would act on it shows as `\u{1b}`. */
export const plain = (text: string) => text.replace(ACTS, (c) => (c === "\n" || c === "\t" ? c : `\\u{${c.charCodeAt(0).toString(16)}}`));
/** The same on one line. */
export const line = (text: string) => plain(text).replace(/\s+/g, " ");
/** Compact JSON. It stays JSON: these characters are inside its strings only. */
export const compact = (value: unknown) => JSON.stringify(value).replace(ACTS, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

export const time = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")}Z`;

/** Who and what an id stands for. */
export interface Names { user(id: number): string; channel(id: number): string }
export const noNames: Names = { user: String, channel: String };
export function namesFrom(boot: Boot): Names {
  const users = new Map(boot.users.map((u) => [u.id, `@${u.handle}`])), user = (id: number) => users.get(id) ?? String(id);
  const channels = new Map(boot.channels.map((c) => [c.id, c.name === null ? (c.member_ids ?? []).filter((id) => id !== boot.me.user.id).map(user).join(", ") || user(boot.me.user.id) : `#${c.name}`]));
  return { user, channel: (id) => channels.get(id) ?? String(id) };
}

/** The columns of each list, by the names of the fields. */
const COLUMNS: Partial<Record<Op, string[]>> = {
  "auth.sessions": ["id", "user_agent", "created_at", "last_used_at", "current"],
  "invite.list": ["id", "created_by", "uses", "max_uses", "created_at", "expires_at"],
  "user.list": ["id", "handle", "name", "role", "kind", "status", "deactivated_at"],
  "token.list": ["id", "name", "created_at", "last_used_at"],
  "channel.list": ["id", "name", "kind", "member_count", "topic", "archived_at"],
  "channel.members": ["user_id", "joined_at"],
  "webhook.list": ["id", "kind", "name", "channel_id", "url", "created_by", "created_at"],
};
const HEADS: Record<string, string> = { user_id: "user", created_by: "by", channel_id: "channel", member_count: "people" };
const head = (field: string) => (HEADS[field] ?? field.replace(/_at$/, "")).replaceAll("_", " ").toUpperCase();

function cell(field: string, value: unknown, names: Names): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    if (field === "at" || field.endsWith("_at")) return time(value);
    if (field === "user_id" || field === "created_by" || field === "invited_by") return line(names.user(value));
    if (field === "channel_id") return line(names.channel(value));
  }
  if (typeof value === "boolean") return value ? "yes" : "no";
  return line(field === "handle" ? `@${value}` : String(value));
}

/** On a terminal some characters take two places, and some none. */
const pad = (text: string, wide: number) => text + " ".repeat(Math.max(0, wide - Bun.stringWidth(text)));
function table(heads: string[], rows: string[][]) {
  const wide = heads.map((h, i) => Math.max(h.length, ...rows.map((r) => Bun.stringWidth(r[i]!))));
  return [heads, ...rows].map((row) => row.map((text, i) => pad(text, wide[i]!)).join("  ").trimEnd()).join("\n");
}

const bytes = (size: number) => (size < 1000 ? `${size} B` : size < 1_000_000 ? `${(size / 1000).toFixed(0)} KB` : `${(size / 1_000_000).toFixed(1)} MB`);
/** `4210  2026-03-12 14:30Z  @mia  The new rack is in.`, and below it what belongs to it. */
export function message(m: Message, names: Names, withChannel: boolean) {
  const start = [m.id, time(m.created_at), ...(withChannel ? [line(names.channel(m.channel_id))] : []), line(names.user(m.user_id))].join("  ");
  const text = m.deleted_at ? "(deleted)" : `${plain(m.text)}${m.edited_at ? " (edited)" : ""}`;
  const below = [
    ...m.files.map((f) => `[file ${f.id}] ${line(f.name)} (${bytes(f.size)})`),
    ...(m.reactions.length ? [m.reactions.map((r) => `${line(r.emoji)} ${r.user_ids.length}`).join("  ")] : []),
    ...(m.reply_count ? [`[${m.reply_count} ${m.reply_count === 1 ? "reply" : "replies"}]`] : []),
  ];
  return [...`${start}  ${text}`.trimEnd().split("\n"), ...below].map((part, i) => (i && part ? `    ${part}` : part)).join("\n");
}

/** One thing: a line for each field that has a value. What is inside a field gets the names of both, such as `workspace.name`. */
function fields(value: Json, names: Names, before = ""): [string, string][] {
  return Object.entries(value).flatMap(([name, inner]): [string, string][] => {
    const path = before + name;
    if (Array.isArray(inner)) {
      return inner.some((one) => typeof one === "object") ? [[path, `${inner.length}`]] : [[path, inner.map((one) => cell(name.replace(/_ids$/, "_id"), one, names)).join(", ")]];
    }
    return typeof inner === "object" && inner !== null ? fields(inner as Json, names, `${path}.`) : [[path, cell(name, inner, names)]];
  });
}

const isMessage = (value: Json) => typeof value.text === "string" && "thread_id" in value;
/** Whether the text for people says names where the answer has ids. */
export const needsNames = (op: Op, answer: Json) => {
  const items = answer.items as Json[] | undefined;
  return op !== "event.list" && op !== "client.boot" && (items ? items.length > 0 && !["user.list", "channel.list", "auth.sessions", "token.list"].includes(op) : ["user_id", "created_by", "channel_id"].some((f) => f in answer));
};

/** The answer of an operation, for a person. The note is about the answer and goes to stderr. */
export function forPeople(op: Op, answer: Json, names: Names): { text: string; note?: string } {
  if (op === "message.list") {
    const page = answer as MessagePage, first = page.items[0], last = page.items.at(-1);
    const all = page.root ? [page.root, ...page.items] : page.items;
    const more = [...(page.has_older && first ? [`older: --before ${first.id}`] : []), ...(page.has_newer && last ? [`newer: --after ${last.id}`] : [])];
    return { text: all.map((m) => message(m, names, false)).join("\n"), note: all.length ? more.length ? `There is more. ${more.join(", ")}` : undefined : "No messages." };
  }
  if (op === "event.list") {
    const page = answer as EventPage;
    return { text: page.items.map(compact).join("\n"), note: page.reset ? "Too long ago. Start again without --since." : `${page.truncated ? "There is more" : "For what comes next"}: --since ${page.seq}` };
  }
  if (Array.isArray(answer.items)) {
    const items = answer.items as Json[], { truncated, next_cursor: next } = answer as unknown as List<Json>;
    const note = !items.length ? "Nothing found." : truncated ? `There is more: --cursor ${line(String(next))}` : undefined;
    if (op === "search.messages") return { text: (items as Message[]).map((m) => message(m, names, true)).join("\n"), note };
    const columns = COLUMNS[op] ?? Object.keys(items[0] ?? {});
    return { text: items.length ? table(columns.map(head), items.map((item) => columns.map((c) => cell(c, item[c], names)))) : "", note };
  }
  if (isMessage(answer)) return { text: message(answer as Message, names, true) };
  const rows = fields(answer, names).filter(([, value]) => value), wide = Math.max(0, ...rows.map(([name]) => name.length));
  return { text: rows.map(([name, value]) => `${name.padEnd(wide)}  ${value}`).join("\n") };
}
