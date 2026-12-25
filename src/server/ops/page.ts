import type { List } from "../../api/types";
import { invalid } from "../fail";

/** At most `most`, and never none. */
export function limitOf(limit: number, most: number) {
  if (limit === 0) throw invalid("Ask for 1 or more.").at("limit");
  return Math.min(limit, most);
}
/** A cursor is the last id of the page before. */
export function cursorOf(cursor: string | undefined, start: number) {
  if (cursor === undefined) return start;
  const id = /^\d{1,16}$/.test(cursor) ? Number(cursor) : 0;
  if (id < 1 || !Number.isSafeInteger(id)) throw invalid("That cursor doesn’t work. Leave it out to start over.").at("cursor");
  return id;
}
/** One page. `read` is asked for one more than fits, to see whether there is another. */
export function page<T>(limit: number, id: (item: T) => number, read: (most: number) => T[]): List<T> {
  const found = read(limit + 1), items = found.slice(0, limit), truncated = found.length > limit;
  return { items, count: items.length, limit, truncated, next_cursor: truncated ? String(id(items.at(-1)!)) : null };
}
/** One that is short by rule. */
export const short = <T>(items: T[], limit: number): List<T> => ({ items, count: items.length, limit, truncated: false, next_cursor: null });
