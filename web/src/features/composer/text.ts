/** As the server cleans the text of a message (contract, section 1): it counts what is left, and so does the counter. */
export const clean = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").replace(/^(?:[^\S\n]*\n)+/, "").trimEnd();

/** Letters as a person counts them, not as JavaScript stores them. */
export const lengthOf = (text: string) => {
  let length = 0;
  for (const _ of text) length++;
  return length;
};

const FROM = 500;

/** What the line under the box says once the limit is near. */
export function counter(length: number, limit: number) {
  const left = limit - length, letters = (n: number) => `${n} ${n === 1 ? "character" : "characters"}`;
  return left > FROM ? undefined : left < 0 ? `${letters(-left)} too long` : `${letters(left)} left`;
}

/** What somebody is about to name: from where in the text, and what they have typed of it. */
export type Asked = { kind: "@" | "#" | ":"; from: number; word: string };

const AT_CARET = [["@", /(?:^|\s)@([\p{L}\p{M}\p{N}._-]*)$/u], ["#", /(?:^|\s)#([\p{L}\p{M}\p{N}_-]*)$/u], [":", /(?:^|\s):([a-z0-9_+-]{2,})$/iu]] as const;

/** Whether the end of this text is in a code block, or in code in its line. Nothing is a name there. */
function inCode(text: string) {
  if ((text.match(/^ {0,3}(?:```|~~~)/gm)?.length ?? 0) % 2 === 1) return true;
  return (text.slice(text.lastIndexOf("\n") + 1).match(/`+/g)?.length ?? 0) % 2 === 1;
}

/** The name that is being typed just before the caret. */
export function askedAt(text: string, caret: number): Asked | undefined {
  const before = text.slice(0, caret);
  for (const [kind, form] of AT_CARET) {
    const word = form.exec(before)?.[1];
    if (word !== undefined && !inCode(before)) return { kind, from: caret - word.length - 1, word };
  }
}

/** `:tada:` typed in full, just before the caret. */
export function namedAt(text: string, caret: number) {
  const before = text.slice(0, caret), name = /(?:^|[^\w:]):([a-z0-9_+-]+):$/i.exec(before)?.[1];
  return name === undefined || inCode(before) ? undefined : { name: name.toLowerCase(), from: caret - name.length - 2 };
}

/** Puts a mark around what is selected, or takes it off again. What to write from where to where, and what is selected then. */
export function marked(text: string, start: number, end: number, mark: string) {
  const n = mark.length, inner = text.slice(start, end);
  if (text.slice(start - n, start) === mark && text.slice(end, end + n) === mark) return { from: start - n, to: end + n, text: inner, select: [start - n, end - n] as const };
  return { from: start, to: end, text: mark + inner + mark, select: [start + n, end + n] as const };
}
