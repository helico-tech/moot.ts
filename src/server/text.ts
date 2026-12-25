/** What people type, cleaned and checked: contract.md, section 1, "Text and limits". The words are those of ui.md, section 8. */
import { invalid } from "./fail";

export const MAX_MESSAGE = 8000;
export const MIN_PASSWORD = 10;
const length = (text: string) => { let n = 0; for (const _ of text) n++; return n; };
const tooLong = (max: number) => invalid(`Use at most ${max} characters.`);
/** Half of a pair, which no UTF-8 can hold. */
const whole = (text: string) => text.toWellFormed();

/** One line: no control or invisible characters, single spaces, none at the ends. */
export const line = (text: string) =>
  whole(text).replace(/[^\P{Cc}\s\u0085]|[\u200b\ufeff\u202a-\u202e\u2066-\u2069]/gu, "").replace(/[\s\u0085]+/gu, " ").trim(); // `\s` has U+FEFF too: that one goes first

/** What somebody writes, with its lines. Spaces at the start of the first line stay: they can be code. */
export const block = (text: string) =>
  whole(text).replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trimEnd().replace(/^(?:[^\S\n]*\n)+/, "");

/** The text of a message. `empty`: it may have none, because there are files. */
export function message(text: string, empty = false) {
  const clean = block(text), n = length(clean);
  if (n === 0 && !empty) throw invalid("Write something first.").at("text");
  if (n > MAX_MESSAGE) throw tooLong(MAX_MESSAGE).at("text");
  return clean;
}
export function nonce(text: string) {
  if (!/^[\x20-\x7e]{1,64}$/.test(text)) throw invalid("Use 1 to 64 letters, numbers and signs.").at("nonce");
  return text;
}
/** The name of a person, a bot, a token, a webhook or the workspace. */
export function name(text: string, field = "name") {
  const clean = line(text), n = length(clean);
  if (n === 0) throw invalid("Enter a name.").at(field);
  if (n > 80) throw tooLong(80).at(field);
  return clean;
}
const upTo = (max: number, field: string) => (text: string) => {
  const clean = line(text);
  if (length(clean) > max) throw tooLong(max).at(field);
  return clean;
};
export const topic = upTo(300, "topic");
export const status = upTo(80, "status");

/** The name of a channel, without its `#`: contract.md, section 6, "Channel names". */
export function channelName(text: string) {
  const clean = whole(text).trim().replace(/^#/, "").trim().toLowerCase().replace(/\s+/gu, "-"), no = (why: string) => invalid(why).at("name");
  if (!clean) throw no("Enter a name.");
  if (!/^[\p{Alphabetic}\p{N}_-]+$/u.test(clean)) throw no("Use letters, numbers, dashes and underscores.");
  if (length(clean) > 80) throw tooLong(80).at("name");
  if (!/^[\p{Alphabetic}\p{N}]/u.test(clean)) throw no("Start with a letter or a number.");
  if (!/\p{Alphabetic}/u.test(clean)) throw no("Use at least one letter."); // digits alone are the id of a channel
  return clean;
}

/** `@Mia` and `mia` are the same one. */
export function handle(text: string) {
  const clean = text.trim().toLowerCase().replace(/^@/, ""), no = (why: string) => invalid(why).at("handle");
  if (!clean) throw no("Enter a handle.");
  if (!/^[a-z0-9._-]+$/.test(clean)) throw no("Use letters, numbers, dots, dashes and underscores.");
  if (clean.length > 32) throw tooLong(32).at("handle");
  if (!/^[a-z](?:.*[a-z0-9])?$/.test(clean)) throw no("Start with a letter, and end with a letter or a number.");
  if (["channel", "here", "everyone", "all"].includes(clean)) throw no("That handle is taken."); // words that mean everybody
  return clean;
}
/** The same, or nothing when nobody can have it. */
export function handleOrNone(text: unknown) {
  try { return typeof text === "string" ? handle(text) : ""; } catch { return ""; }
}
/** A password that somebody chooses. It is taken exactly as it is typed. */
export function newPassword(text: string, field = "password") {
  if (length(text) < MIN_PASSWORD) throw invalid(`Use at least ${MIN_PASSWORD} characters.`).at(field);
  return typedPassword(text, field);
}
/** A password that somebody signs in with. One that is too short is simply wrong. */
export function typedPassword(text: string, field = "password") {
  if (length(text) > 200) throw tooLong(200).at(field);
  return text;
}
export function emoji(text: string) {
  if (!text || Buffer.byteLength(text) > 32 || /[\s\p{Cc}]/u.test(text) || !/[^\x00-\x7f]/.test(text) || !text.isWellFormed()) throw invalid("Use one emoji.").at("emoji");
  return text;
}
/** What follows the last slash, as one line, with its extension when it is cut. */
export function fileName(text: string) {
  const clean = line(text.split(/[/\\]/).at(-1)!);
  if (!clean || clean === "." || clean === "..") return "file";
  const all = [...clean];
  if (all.length <= 200) return clean;
  const end = [.../\.[^.]{1,20}$/u.exec(clean)?.[0] ?? ""];
  return all.slice(0, 200 - end.length).join("") + end.join("");
}

/** Without what stands in code: contract.md, section 6, "Mentions in text". */
export function withoutCode(text: string) {
  const kept: string[] = [];
  let fence: string | undefined;
  for (const row of text.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(row);
    if (fence === undefined) {
      if (mark && !(mark[1]![0] === "`" && mark[2]!.includes("`"))) { fence = mark[1]!; kept.push(" "); } else kept.push(row);
    } else if (mark && mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && !mark[2]!.trim()) fence = undefined;
  }
  const rest = kept.join("\n"), runs = [...rest.matchAll(/`+/g)];
  let out = "", from = 0;
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i]!, close = runs.findIndex((run, j) => j > i && run[0].length === open[0].length);
    if (close < 0) continue;
    out += `${rest.slice(from, open.index)} `;
    from = runs[close]!.index + open[0].length;
    i = close;
  }
  return out + rest.slice(from);
}
/** The handles behind an `@`, and `channel`. Whether somebody has them is for the caller. */
export function mentioned(text: string): Set<string> {
  const found = new Set<string>();
  for (const [, name] of withoutCode(text).matchAll(/(?<![\p{Alphabetic}\p{N}_@/.\\-])@([A-Za-z0-9._-]+)/gu)) {
    const clean = name!.replace(/[._-]+$/, "").toLowerCase();
    if (clean) found.add(clean);
  }
  return found;
}

/** A search, as FTS5 takes it: nothing a person types is syntax. */
export function search(query: string) {
  const clean = whole(query).replace(/\p{Cc}/gu, " "); // SQLite reads no further than a NUL
  if (length(clean) < 1 || length(clean) > 200) throw (length(clean) ? tooLong(200) : invalid("Type a word to search for.")).at("query");
  const parts: string[] = [], good = (part: string) => /[\p{L}\p{N}]/u.test(part);
  let rest = clean.replace(/"([^"]*)"/g, (_, phrase: string, at: number) => { parts.push(`${at}\0"${phrase}"`); return " ".repeat(phrase.length + 2); });
  rest = rest.replaceAll('"', " ");
  for (const word of rest.matchAll(/\S+/g)) parts.push(`${word.index}\0"${word[0]}"*`);
  const all = parts.map((part) => part.split("\0") as [string, string]).sort((a, b) => Number(a[0]) - Number(b[0])).map(([, part]) => part.replaceAll("\0", "")).filter(good).slice(0, 10);
  if (!all.length) throw invalid("Type a word to search for.").at("query");
  return all.join(" ");
}

/** A message on one line, for a notification. */
export function summary(text: string, max = 140) {
  const plain = line(text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^[#>\s]+/gm, "").replace(/[`*~]/g, "")), all = [...plain];
  return all.length > max ? `${all.slice(0, max - 1).join("")}…` : plain;
}
/** Slack's links and escapes, as Markdown. */
export function fromSlack(text: string) {
  const clean = block(text.replace(/<(https?:\/\/[^|>\s]+)\|([^>]*)>/g, "[$2]($1)").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")), all = [...clean];
  return all.length > MAX_MESSAGE ? `${all.slice(0, MAX_MESSAGE - 1).join("")}…` : clean;
}
