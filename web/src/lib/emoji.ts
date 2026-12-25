import type { Gemoji } from "gemoji";
import { keepMine, keptList } from "./drafts";

export type Emoji = Pick<Gemoji, "emoji" | "names" | "tags"> & { group: string };

/** Unicode's groups in Unicode's order. The faces and the people are one. */
const GROUPS: Record<string, string> = {
  "Smileys & Emotion": "Smileys and people", "People & Body": "Smileys and people", "Animals & Nature": "Animals and nature",
  "Food & Drink": "Food and drink", "Travel & Places": "Travel and places",
};
export const prepare = (all: Gemoji[]): Emoji[] => all.map(({ emoji, names, tags, category }) => ({ emoji, names, tags, group: GROUPS[category] ?? category }));

let whole: Promise<Emoji[]> | undefined;
/** All of them, which come when they are first needed. */
export function loadEmoji() {
  whole ??= import("gemoji").then(({ gemoji }) => prepare(gemoji), (why: unknown) => { whole = undefined; throw why; });
  return whole;
}

/** What it is called, for people: "party popper" has the short name `tada`. */
export const spoken = ({ names }: Emoji) => names[0]!.replaceAll("_", " ");

const RECENT = 16;
/** Before anybody has picked one. */
const FIRST = ["👍", "🎉", "👀", "✅", "❤️", "😂"];

/** The ones picked last, newest first. */
export function recentEmoji() {
  const mine = keptList("emoji").filter((one) => typeof one === "string");
  return [...new Set([...mine, ...FIRST])].slice(0, RECENT);
}
export const usedEmoji = (emoji: string) => keepMine("emoji", JSON.stringify([...new Set([emoji, ...recentEmoji()])].slice(0, RECENT)));

/** How well it fits, 0 best. Its own names come before what else it is found by, unless that is the very word. */
function rank({ names, tags }: Emoji, word: string) {
  if (names.includes(word)) return 0;
  if (names.some((name) => name.startsWith(word))) return 1;
  const words = word.replaceAll("_", " ");
  if (tags.includes(words)) return 2; // "bicycle" is not first of all no_bicycles
  if (names.some((name) => name.includes(`_${word}`))) return 3;
  if (tags.some((tag) => tag.startsWith(words))) return 4;
  return names.some((name) => name.includes(word)) ? 5 : 6;
}

/** Found by short name and keyword, the best first. Of those that fit as well the ones come first that one uses. */
export function searchEmoji(all: Emoji[], typed: string, recent: string[] = []) {
  const word = typed.trim().toLowerCase().replace(/^:|:$/g, "").replace(/[\s_]+/g, "_");
  const used = (emoji: Emoji) => { const at = recent.indexOf(emoji.emoji); return at < 0 ? recent.length : at; };
  return all.map((emoji) => ({ emoji, fits: rank(emoji, word) })).filter(({ fits }) => fits < 6)
    .sort((a, b) => a.fits - b.fits || used(a.emoji) - used(b.emoji)).map(({ emoji }) => emoji);
}
