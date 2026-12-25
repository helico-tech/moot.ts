/* What somebody wrote and did not send. It is theirs: whoever else signs in in this browser never sees it. */
import { drop, forget, keep, kept } from "./kept";

/** Whose browser this is from now on. What somebody else left in it goes. Before anything kept is read. */
export function claim(user: number) {
  const before = kept("user");
  if (before !== null && before !== String(user)) forget();
  keep("user", String(user));
}

/** Not after signing out, which has emptied it: a page that is on its way out must not write again. */
export function keepMine(key: string, value: string) {
  if (kept("user") === null) return;
  if (value) keep(key, value);
  else drop(key);
}

/** What was kept as JSON, when it is a list still. */
export function keptList(key: string): unknown[] {
  try {
    const list: unknown = JSON.parse(kept(key) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

const place = (channel: number, thread?: number) => `draft.${channel}${thread === undefined ? "" : `.${thread}`}`;

export const draft = (channel: number, thread?: number) => kept(place(channel, thread)) ?? "";
export const keepDraft = (text: string, channel: number, thread?: number) => keepMine(place(channel, thread), text.trim() && text);
