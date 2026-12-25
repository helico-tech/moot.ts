/* What the server found a message by, seen from here: the rules of contract.md, section 6, "Search queries". */

const WORD = /[\p{L}\p{N}\p{M}]+/gu;

/** Capitals and accents do not count. */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (text: string) => [...text.matchAll(WORD)].map(([word]) => fold(word));

/** One thing that a message must have: these words in a row, of which the last may go on when it stood outside quotes. */
type Part = { words: string[]; open: boolean };

export function partsOf(query: string): Part[] {
  const parts: Part[] = [], pieces = query.split('"');
  pieces.forEach((piece, i) => {
    // Between two quotes: a phrase. The last quote can be alone: what is behind it are words.
    if (i % 2 === 1 && i < pieces.length - 1) parts.push({ words: words(piece), open: false });
    else for (const word of piece.split(/\s+/)) parts.push({ words: words(word), open: true });
  });
  return parts.filter((part) => part.words.length > 0).slice(0, 10);
}

/** Whether there is enough to look for: two letters or digits. */
export const enough = (query: string) => query.trim().length >= 2;

/** A message on one line, without its Markdown: a link as its label. */
export const plain = (text: string) =>
  text.replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1").replace(/^\s*(?:#{1,6}|>)\s*/gm, "").replace(/[`*~]/g, "").replace(/\s+/g, " ").trim();

export type Bit = { text: string; hit: boolean };
const BEFORE = 60; // characters that stay in front of the first word found, so that it is in sight

/** The text of a message in pieces, those that were found and those between them. It starts near the first one found. */
export function bits(message: string, query: string): Bit[] {
  const text = plain(message), parts = partsOf(query);
  const all = [...text.matchAll(WORD)].map((match) => ({ at: match.index, end: match.index + match[0].length, word: fold(match[0]), hit: false }));
  all.forEach((_, i) => {
    for (const { words, open } of parts) {
      const fits = words.every((word, n) => { const here = all[i + n]?.word; return open && n === words.length - 1 ? here?.startsWith(word) : here === word; });
      if (fits) for (let n = 0; n < words.length; n++) all[i + n]!.hit = true;
    }
  });
  const hits = all.filter(({ hit }) => hit), first = hits[0]?.at ?? 0;
  // From the start of a word, and never in the middle of one.
  const start = first > 2 * BEFORE ? (all.find(({ at }) => at >= first - BEFORE)?.at ?? 0) : 0;
  const found: Bit[] = [];
  let at = start;
  for (const { at: from, end } of hits) {
    if (from > at) found.push({ text: text.slice(at, from), hit: false });
    found.push({ text: text.slice(from, end), hit: true });
    at = end;
  }
  if (at < text.length) found.push({ text: text.slice(at), hit: false });
  return start > 0 ? [{ text: "…", hit: false }, ...found] : found;
}
