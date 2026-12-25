import { expect, test } from "bun:test";
import { opIds, OPS } from "../src/api/ops";
import { bool, count, id, list, object, oneOf, opt, or, ref, str, time } from "../src/api/schema";
import { ERRORS, type Message } from "../src/api/types";
import { argsOf, type Command, helpOf, nearest, parse, readTime, Usage } from "../src/cli/args";
import { siteUrl } from "../src/cli/client";
import { allCommands, HERE, split } from "../src/cli/commands";
import { compact, line, message, noNames, plain } from "../src/cli/output";
import { backoff } from "../src/cli/watch";

/** The words of an example. Between double quotes a space is text: `moot send general "hi there"`. */
const words = (example: string) => example.split('"').flatMap((part, i) => (i % 2 ? [part] : part.split(/\s+/).filter(Boolean)));

const every: Command = {
  path: "x y", about: "", example: "",
  args: argsOf(object({
    channel: ref(), text: str(), limit: or(count(), 200), thread: opt(id()), notify_level: opt(oneOf(["all", "none"])), private: or(bool(), false),
    files: or(list(id()), []), from: opt(time()),
  }), ["text"]),
};
const typed = (text: string) => parse(every, text.split(" "));

test("what is typed becomes the input", () => {
  expect(parse(every, ["--channel", "#general", "hi there"])).toEqual({ channel: "#general", text: "hi there" });
  expect(typed("--channel 7 --limit=5 --thread 9 --notify-level all --private --files 1 --files 2 --from 2026-03-12 hi")).toEqual({
    channel: "7", text: "hi", limit: 5, thread: 9, notify_level: "all", private: true, files: [1, 2], from: Date.UTC(2026, 2, 12),
  });
  // Text that looks a little like a flag.
  for (const text of ["-", "- a list", "-5", "---"]) expect(parse(every, ["--channel", "a", text]).text).toBe(text);
  expect(parse(every, ["--channel=a=b", "--", "--force"])).toEqual({ channel: "a=b", text: "--force" });
});

test("what cannot be understood is a usage error that says why", () => {
  for (const [wrong, why] of [
    ["hi", "--channel <channel>"], ["--channel 7", "<text>"], ["--channel 7 --limit x hi", "invalid value 'x' for '--limit <limit>'"],
    ["--channel 7 --notify-level loud hi", "[possible values: all, none]"], ["--channel 7 --thred 1 hi", "a similar argument exists: '--thread'"],
    ["--channel 7 --channel 8 hi", "cannot be used multiple times"], ["--channel 7 hi there", "unexpected argument 'there' found"],
    ["--channel --private hi", "a value is required for '--channel <channel>'"], ["--channel 7 --private=no hi", "unexpected value 'no'"],
    ["--channel 7 --from yesterday hi", "write it like 2026-03-12, 3d or 12h"], ["hi --channel", "a value is required"],
  ] as const) {
    expect(() => typed(wrong)).toThrow(Usage);
    expect(() => typed(wrong)).toThrow(why);
  }
});

test("times", () => {
  const now = 1_773_325_800_000;
  expect(["2026-03-12", "3d", "12h", "1773325800000"].map((t) => readTime(t, now))).toEqual([Date.UTC(2026, 2, 12), now - 3 * 86_400_000, now - 12 * 3_600_000, now]);
  expect(["2026-02-30", "2026-3-1", "3w", "", "d"].map((t) => readTime(t, now))).toEqual(Array(5).fill(undefined));
});

test("every operation has a command, and every example works", () => {
  const all = allCommands(), names = all.map((c) => c.path);
  expect(new Set(names).size).toBe(names.length);
  // No command made by hand has the name of a noun.
  const nouns = new Set(opIds.map((op) => op.split(".")[0]!));
  for (const name of [...names.filter((n) => !n.includes(" ")), ...Object.keys(HERE)]) expect(nouns.has(name)).toBe(false);
  expect(names.filter((n) => n.includes(" "))).toEqual(opIds.map((op) => op.replace(".", " ").replaceAll("_", "-")));

  for (const command of all) {
    const [moot, ...rest] = words(command.example), path = command.path.split(" ");
    expect([moot, ...rest.slice(0, path.length)]).toEqual(["moot", ...path]);
    expect(() => parse(command, rest.slice(path.length))).not.toThrow();
    const help = helpOf(command);
    expect(help).toContain(command.about);
    expect(help).toContain(command.example);
    // They go with every command, so no field may have their name.
    for (const arg of command.args) expect(["server", "json", "help"]).not.toContain(arg.name);
  }
  for (const op of opIds) expect(Object.keys(OPS[op].in.fields)).toEqual(argsOf(OPS[op].in, OPS[op].positional).map((a) => a.name));
});

test("a slip of the finger gets a suggestion", () => {
  expect(nearest("mesage", ["message", "member"])).toBe("message");
  expect(nearest("set_role", ["set-role", "show"])).toBe("set-role");
  expect(nearest("chan", ["channel", "client"])).toBe("channel");
  expect(nearest("nothing", ["info"])).toBeUndefined();
});

test("the command is found behind the flags that go before it", () => {
  expect(split(["--server", "http://a", "--json", "serve", "--demo"])).toEqual({ name: "serve", before: ["--server", "http://a", "--json"], after: ["--demo"] });
  expect(split(["send", "a", "--version"]).before).toEqual([]);
});

test("the address of a server", () => {
  expect(["https://chat.example.com", "http://127.0.0.1:8484/", "HTTPS://Chat.example.com"].map(siteUrl)).toEqual(["https://chat.example.com", "http://127.0.0.1:8484", "https://chat.example.com"]);
  for (const wrong of ["chat.example.com", "ftp://chat.example.com", "https://chat.example.com/moot", "https://a@b", "https://", "https://a?b"]) expect(siteUrl(wrong)).toBeUndefined();
});

test("text of others does nothing to the terminal", () => {
  const hostile = "a\u001b[2J\r\nb\u009b2J\u202ec\u2066d“é”\u007f\t🎉";
  expect(plain(hostile)).toBe("a\\u{1b}[2J\\u{d}\nb\\u{9b}2J\\u{202e}c\\u{2066}d“é”\\u{7f}\t🎉");
  expect(line(hostile)).not.toMatch(/[\n\t]/);
  const json = compact({ message: hostile });
  expect(json).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  expect(JSON.parse(json)).toEqual({ message: hostile });
});

test("a message, and what belongs to it", () => {
  const m = {
    id: 4210, channel_id: 1, user_id: 2, text: "One\ntwo", created_at: Date.UTC(2026, 2, 12, 14, 30), edited_at: 1, deleted_at: null, reply_count: 1,
    files: [{ id: 3, name: "quote\u001b.pdf", size: 1_240_000 }], reactions: [{ emoji: "🎉", user_ids: [1, 2] }],
  } as unknown as Message;
  expect(message(m, { ...noNames, user: () => "@ben" }, false)).toBe(
    "4210  2026-03-12 14:30Z  @ben  One\n    two (edited)\n    [file 3] quote\\u{1b}.pdf (1.2 MB)\n    🎉 2\n    [1 reply]");
});

test("the times between tries", () => {
  expect([0, 1, 2, 3, 4, 5, 60].map((n) => backoff(n, 1))).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]);
  expect(backoff(0, 0)).toBe(500);
});

test("every error has the status and the exit code of the contract", async () => {
  const contract = await Bun.file(`${import.meta.dir}/../docs/design/contract.md`).text();
  const rows = contract.split("| Code | HTTP | CLI exit |")[1]!.split("\n").slice(2);
  const table = rows.slice(0, rows.findIndex((row) => !row.startsWith("|"))).map((row) => row.split("|").map((cell) => cell.trim().replaceAll("`", "")));
  expect(Object.fromEntries(table.map(([, code, status, exit]) => [code, { status: Number(status), exit: Number(exit) }]))).toEqual(ERRORS);
});
