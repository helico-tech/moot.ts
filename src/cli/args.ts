/** A command line, read with the JSON Schema of an operation: a flag or a place for each of its fields. */
import type { Json, ObjectSchema } from "../api/schema";

/** What was typed cannot be understood. The first paragraph says why; the rest helps. */
export class Usage extends Error {}

type Shape = { kind: "text" | "whole" | "time" | "yes" } | { kind: "choice"; of: string[] };
export interface Arg {
  /** The field of the input. */
  name: string;
  shape: Shape;
  many: boolean;
  required: boolean;
  /** Its place among what is typed without a flag, from 0. */
  place?: number;
  help: string;
}
export interface Command {
  /** What is typed for it: `message send`. */
  path: string;
  about: string;
  args: Arg[];
  example: string;
}

/** `max_uses` is `--max-uses`. */
export const kebab = (name: string) => name.replaceAll("_", "-");

function shapeOf(schema: Json): { shape: Shape; many: boolean } {
  const one = (kind: "text" | "whole" | "time" | "yes") => ({ shape: { kind }, many: false });
  if (schema.format === "unix-ms") return one("time");
  if (Array.isArray(schema.enum)) return { shape: { kind: "choice", of: schema.enum as string[] }, many: false };
  if (schema.type === "array") return { shape: shapeOf(schema.items as Json).shape, many: true };
  if (schema.type === "string") return one("text");
  if (schema.type === "integer") return one("whole");
  if (schema.type === "boolean") return one("yes");
  // An id or a name: the server takes both as text.
  if (Array.isArray(schema.anyOf) && schema.anyOf.some((part: Json) => part.type === "string")) return one("text");
  throw new Error(`cannot be typed on a command line: ${JSON.stringify(schema)}`);
}

/** The arguments of an operation. Those in `positional` are typed without a flag, in that order. */
export function argsOf(input: ObjectSchema, positional: readonly string[]): Arg[] {
  const json = input.json(), required = (json.required ?? []) as string[];
  return Object.entries(json.properties as Record<string, Json>).map(([name, schema]) => {
    const place = positional.indexOf(name), fallback = schema.default;
    const extra = fallback === undefined || fallback === false || fallback === "" || Array.isArray(fallback) ? "" : `[default: ${fallback}]`;
    return {
      name, ...shapeOf(schema), required: required.includes(name), ...(place < 0 ? {} : { place }),
      help: [schema.description, extra].filter(Boolean).join(" "),
    };
  });
}

const DAY = 86_400_000;
/** `2026-03-12` (midnight UTC), `3d` or `12h` (ago), or Unix milliseconds. */
export function readTime(typed: string, now = Date.now()): number | undefined {
  const ago = /^(\d{1,6})([dh])$/.exec(typed);
  if (ago) return now - Number(ago[1]) * (ago[2] === "d" ? DAY : DAY / 24);
  if (/^\d{4}-\d\d-\d\d$/.test(typed)) {
    const at = Date.parse(`${typed}T00:00:00Z`);
    // Some engines read 30 February as 2 March.
    return Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== typed ? undefined : at;
  }
  return wholeNumber(typed);
}
const wholeNumber = (typed: string) => (/^-?\d+$/.test(typed) && Number.isSafeInteger(Number(typed)) ? Number(typed) : undefined);

/** How it is written in help and in errors: `--channel <channel>`, `<text>`, `[text]`. */
export function shown(arg: Arg): string {
  const name = kebab(arg.name), dots = arg.many && arg.place !== undefined ? "..." : "";
  if (arg.place !== undefined) return (arg.required ? `<${name}>` : `[${name}]`) + dots;
  return arg.shape.kind === "yes" ? `--${name}` : `--${name} <${name}>`;
}

function read(arg: Arg, typed: string): unknown {
  const wrong = (why: string) => { throw new Usage(`invalid value '${typed}' for '${shown(arg)}'${why}`); };
  switch (arg.shape.kind) {
    case "whole": return wholeNumber(typed) ?? wrong(": it must be a whole number");
    case "time": return readTime(typed) ?? wrong(": write it like 2026-03-12, 3d or 12h");
    case "choice": return arg.shape.of.includes(typed) ? typed : wrong(`\n  [possible values: ${arg.shape.of.join(", ")}]`);
    default: return typed;
  }
}

/** How many letters to change, add, drop or swap to get from one to the other. */
function distance(a: string, b: string) {
  let before = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j - 1]! + 1, before[j]! + 1, before[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    before = row;
  }
  return before[b.length]!;
}
/** The one that was probably meant. */
export function nearest(typed: string, known: readonly string[]): string | undefined {
  const wanted = kebab(typed.toLowerCase());
  const [best] = known.map((name) => ({ name, far: name.startsWith(wanted) && wanted.length > 1 ? 0.5 : distance(wanted, name) })).sort((a, b) => a.far - b.far);
  return best && best.far <= Math.max(1, Math.floor(wanted.length / 3)) ? best.name : undefined;
}

/** `- a list` and `-5` are text; `-x` and `--name` are flags. */
const isFlag = (word: string) => /^--?[a-z]/i.test(word);

/** What was typed, as the input of the operation. A field that was not typed is left out. */
export function parse(command: Command, words: readonly string[]): Json {
  const out: Json = {}, places = command.args.filter((a) => a.place !== undefined).sort((a, b) => a.place! - b.place!);
  const flags = command.args.filter((a) => a.place === undefined);
  const put = (arg: Arg, typed: string) => {
    const value = read(arg, typed);
    if (arg.many) ((out[arg.name] ??= []) as unknown[]).push(value);
    else if (arg.name in out) throw new Usage(`the argument '${shown(arg)}' cannot be used multiple times`);
    else out[arg.name] = value;
  };
  let place = 0, onlyText = false;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (!onlyText && word === "--") { onlyText = true; continue; }
    if (onlyText || !isFlag(word)) {
      const arg = places[place];
      if (!arg) throw new Usage(`unexpected argument '${word}' found${places.at(-1)?.shape.kind === "text" ? "\n\n  tip: put text with spaces between quotes" : ""}`);
      put(arg, word);
      if (!arg.many) place++;
      continue;
    }
    const at = word.indexOf("="), name = at < 0 ? word : word.slice(0, at), given = at < 0 ? undefined : word.slice(at + 1);
    const arg = flags.find((a) => `--${kebab(a.name)}` === name);
    if (!arg) {
      const meant = nearest(name.replace(/^-+/, ""), flags.map((a) => kebab(a.name)));
      throw new Usage(`unexpected argument '${name}' found${meant ? `\n\n  tip: a similar argument exists: '--${meant}'` : ""}`);
    }
    if (arg.shape.kind === "yes") {
      if (given !== undefined) throw new Usage(`unexpected value '${given}' for '${name}' found; no more were expected`);
      out[arg.name] = true;
      continue;
    }
    const value = given ?? words[++i];
    if (value === undefined || (given === undefined && isFlag(value))) throw new Usage(`a value is required for '${shown(arg)}' but none was supplied`);
    put(arg, value);
  }
  const missing = command.args.filter((a) => a.required && !(a.name in out));
  if (missing.length) throw new Usage(`the following required arguments were not provided:\n${missing.map((a) => `  ${shown(a)}`).join("\n")}`);
  return out;
}

const GLOBAL: [string, string][] = [
  ["--server <url>", "The server that a command asks [default: where you signed in, else http://127.0.0.1:8484]"],
  ["--json", "One compact line, for programs"],
  ["-h, --help", "Print help"],
];
export const columns = (rows: readonly (readonly [string, string])[]) => {
  const wide = Math.max(0, ...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(wide)}  ${right}`.trimEnd()).join("\n");
};
export const globalFlags = () => `Options:\n${columns(GLOBAL)}`;

export function usageLine({ path, args }: Command) {
  const places = args.filter((a) => a.place !== undefined).sort((a, b) => a.place! - b.place!), flags = args.filter((a) => a.place === undefined);
  return ["Usage: moot", path, "[OPTIONS]", ...flags.filter((a) => a.required).map(shown), ...places.map(shown)].join(" ");
}

export function helpOf(command: Command) {
  const row = (arg: Arg): [string, string] =>
    [shown(arg), [arg.help, arg.shape.kind === "choice" ? `[possible values: ${arg.shape.of.join(", ")}]` : ""].filter(Boolean).join(" ")];
  const places = command.args.filter((a) => a.place !== undefined).sort((a, b) => a.place! - b.place!), flags = command.args.filter((a) => a.place === undefined);
  return [
    command.about, usageLine(command),
    ...(places.length ? [`Arguments:\n${columns(places.map(row))}`] : []),
    `Options:\n${columns([...flags.map(row), ...GLOBAL])}`,
    `Example: ${command.example}`,
  ].join("\n\n");
}
