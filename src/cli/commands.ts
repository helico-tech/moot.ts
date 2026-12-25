/** The commands: one for each operation of the table, the short forms, `login` and `watch`. */
import { type Input, isOp, type Op, opIds, OPS } from "../api/ops";
import type { Json, ObjectSchema } from "../api/schema";
import { type Arg, argsOf, columns, type Command, globalFlags, helpOf, kebab, nearest, parse, Usage, usageLine } from "./args";
import { ask, Failure, siteUrl, type Who } from "./client";
import { login, storedLogin } from "./login";
import { compact, forPeople, namesFrom, needsNames, noNames, print, say } from "./output";
import { watch } from "./watch";

/** They run on the machine of the server, and read their own flags. */
export const HERE = {
  serve: "Runs the server, with the web app inside",
  "setup-link": "Makes a new link to set moot up with. Earlier ones stop working",
  "reset-link": "Makes a link with which someone sets a new password",
  backup: "Copies everything into a new folder, also while the server runs",
};
const DEFAULT = "http://127.0.0.1:8484";

interface Typed { input: Json; json: boolean; server?: string }
interface Runs extends Command { run(typed: Typed): Promise<void> }

const commandOf = (op: Op): Command => {
  const { summary, example, positional } = OPS[op];
  return { path: op.split(".").map(kebab).join(" "), about: summary, args: argsOf(OPS[op].in as ObjectSchema, positional), example };
};

/** The server to ask, and who asks. A token goes to the server it was made on, and to no other. */
function caller(named: string | undefined, needed: boolean): Who {
  const stored = storedLogin(), server = named ?? stored?.server ?? DEFAULT;
  if (stored?.server === server) return { server, headers: { authorization: `Bearer ${stored.token}` } };
  if (needed) throw new Failure("unauthorized", `You are not signed in at ${server}. Run: moot login ${server}`);
  return { server, headers: {} };
}

async function call(op: Op, input: Json, { json, server }: Typed) {
  const who = caller(server, OPS[op].who !== "anyone");
  if ((op === "message.send" || op === "message.edit") && input.text === "-") input.text = await Bun.stdin.text();
  const { answer } = await ask(who, op, input as Input<typeof op>);
  if (json) return print(compact(answer));
  // Only for the look of it: what was asked for is done, so a failure here changes nothing.
  const names = needsNames(op, answer) ? await ask(who, "client.boot", {}).then((r) => namesFrom(r.answer), () => noNames) : noNames;
  const { text, note } = forPeople(op, answer, names);
  print(text);
  if (note) say(note);
}

const operation = (op: Op): Runs => ({ ...commandOf(op), run: (typed) => call(op, typed.input, typed) });

/** An operation under a name of one word, with other places for what is typed. */
function short(path: string, op: Op, places: string[], about: string, example: string): Runs {
  const args = argsOf(OPS[op].in as ObjectSchema, places);
  return { path, about, args, example, run: (typed) => call(op, typed.input, typed) };
}
const flag = (name: string, help: string): Arg => ({ name, shape: { kind: "yes" }, many: false, required: false, help });

const send = short("send", "message.send", ["channel", "text"], "Writes a message in a channel, or to @someone. With - as the text it reads stdin", 'moot send plans "The new rack is in."');
const SHORT: Record<string, Runs> = {
  send: {
    ...send,
    args: send.args.map((arg) => (arg.name === "channel" ? { ...arg, help: "An id, a name or `#name`; or `@handle` for a direct message." } : arg)),
    async run(typed) {
      const { channel } = typed.input;
      if (typeof channel === "string" && channel.startsWith("@")) {
        const { answer } = await ask(caller(typed.server, true), "dm.open", { users: [channel] });
        typed.input.channel = answer.id;
      }
      await call("message.send", typed.input, typed);
    },
  },
  log: short("log", "message.list", ["channel"], "The newest messages of a channel, or of one thread with --thread", "moot log plans --limit 20"),
  channels: short("channels", "channel.list", [], "Every public channel, and the private ones you are in", "moot channels"),
  find: {
    ...short("find", "search.messages", ["query"], "Finds messages by their words", "moot find new rack --author ben"),
    args: argsOf(OPS["search.messages"].in, ["query"]).map((arg) => (arg.name === "query" ? { ...arg, many: true } : arg)),
    run: (typed) => call("search.messages", { ...typed.input, query: (typed.input.query as string[]).join(" ") }, typed),
  },
  watch: {
    path: "watch", about: "Prints one JSON line for each event, as it happens, until you stop it", example: "moot watch --mentions",
    args: [flag("mentions", "Only new messages that are for you.")],
    run: ({ input, server }) => watch(caller(server, true), input.mentions === true),
  },
  login: {
    path: "login", about: "Signs in to a server, and remembers it for the commands after it", example: "moot login https://chat.example.com",
    args: [
      { name: "url", shape: { kind: "text" }, many: false, required: true, place: 0, help: "The address of the server." },
      flag("token", "Reads an access token from stdin, in place of a handle and a password."),
    ],
    run: ({ input, json }) => login(readUrl(String(input.url), "<url>"), input.token === true, json),
  },
};

function readUrl(typed: string, where: string) {
  const url = siteUrl(typed);
  if (!url) throw new Usage(`invalid value '${typed}' for '${where}': write it like https://chat.example.com`);
  return url;
}

const nouns = [...new Set(opIds.map((op) => op.split(".")[0]!))];
const verbsOf = (noun: string) => opIds.filter((op) => op.startsWith(`${noun}.`)).map((op) => kebab(op.slice(noun.length + 1)));
export const allCommands = (): Command[] => [...Object.values(SHORT), ...opIds.map(commandOf)];

const rootHelp = () => [
  "Team chat a small team hosts for itself", "Usage: moot [OPTIONS] <COMMAND>",
  `Every day:\n${columns(Object.entries(SHORT).map(([name, { about }]) => [name, about]))}`,
  `On the machine of the server:\n${columns(Object.entries(HERE))}`,
  `Everything else:\n${columns(nouns.map((noun) => [noun, verbsOf(noun).join(", ")]))}`,
  `Options:\n${columns([...GLOBAL_OF_ROOT])}\n\n${globalFlags().replace("Options:", "With every command that asks a server:")}`,
  "moot help <command> says more about one.",
].join("\n\n");
const GLOBAL_OF_ROOT: [string, string][] = [["-h, --help", "Print help"], ["-V, --version", "Print version"]];
const nounHelp = (noun: string) => [
  `Usage: moot ${noun} [OPTIONS] <COMMAND>`,
  `Commands:\n${columns(verbsOf(noun).map((verb) => [verb, OPS[`${noun}.${verb.replaceAll("-", "_")}` as Op].summary]))}`,
  globalFlags(),
].join("\n\n");

/** Takes out the flags that go with every command. After `--` everything is text. */
function globals(words: readonly string[]) {
  const rest: string[] = [], out: { json: boolean; help: boolean; server?: string } = { json: false, help: false };
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (word === "--") { rest.push(...words.slice(i)); break; }
    if (word === "--json") out.json = true;
    else if (word === "-h" || word === "--help") out.help = true;
    else if (word === "--server" || word.startsWith("--server=")) {
      const typed = word === "--server" ? words[++i] : word.slice("--server=".length);
      if (typed === undefined || typed.startsWith("-")) throw new Usage("a value is required for '--server <url>' but none was supplied");
      out.server = readUrl(typed, "--server <url>");
    } else rest.push(word);
  }
  return { ...out, rest };
}

/** The first word that is not a flag for every command, and what comes after it. */
export function split(words: readonly string[]): { name?: string; before: string[]; after: string[] } {
  let i = 0;
  while (i < words.length && words[i]!.startsWith("-")) i += words[i] === "--server" ? 2 : 1;
  return { name: words[i], before: words.slice(0, i), after: words.slice(i + 1) };
}

const unknown = (name: string, known: string[]) => {
  const meant = nearest(name, known);
  return new Usage(`unrecognized subcommand '${name}'${meant ? `\n\n  tip: a similar subcommand exists: '${meant}'` : ""}`);
};

/** Runs what was typed: the exit code. The answer goes to stdout, what went wrong to stderr. */
export async function run(words: readonly string[]): Promise<number> {
  // Before anything is read, because the reading itself may fail.
  const end = words.indexOf("--"), asJson = (end < 0 ? words : words.slice(0, end)).includes("--json");
  let usage = "Usage: moot [OPTIONS] <COMMAND>";
  try {
    const { rest, help: flagged, json, server } = globals(words);
    const help = flagged || rest[0] === "help";
    if (rest[0] === "help") rest.shift();
    const [name, ...after] = rest;
    if (name === undefined) {
      if (help) { print(rootHelp()); return 0; }
      if (words.length) throw new Usage("'moot' requires a subcommand but one was not provided");
      say(rootHelp());
      return 2;
    }
    let command: Runs, typed = after;
    if (Object.hasOwn(SHORT, name)) command = SHORT[name]!;
    else if (nouns.includes(name)) {
      usage = `Usage: moot ${name} [OPTIONS] <COMMAND>`;
      const [verb, ...more] = after;
      if (verb === undefined) {
        if (help) { print(nounHelp(name)); return 0; }
        if (words.length > 1) throw new Usage(`'moot ${name}' requires a subcommand but one was not provided`);
        say(nounHelp(name));
        return 2;
      }
      const id = `${name}.${verb.replaceAll("-", "_")}`;
      if (!isOp(id) || verb.includes("_")) throw unknown(verb, verbsOf(name));
      command = operation(id);
      typed = more;
    } else if (name.startsWith("-")) throw new Usage(`unexpected argument '${name}' found`);
    else throw unknown(name, [...Object.keys(SHORT), ...Object.keys(HERE), ...nouns]);
    if (help) { print(helpOf(command)); return 0; }
    usage = usageLine(command);
    await command.run({ input: parse(command, typed), json, server });
    return 0;
  } catch (e) {
    if (e instanceof Failure) return e.print(asJson);
    if (!(e instanceof Usage)) throw e;
    if (asJson) return new Failure("invalid", e.message.split("\n\n")[0]!).print(true);
    say(`error: ${e.message}\n\n${usage}\n\nFor more information, try '--help'.`);
    return 2;
  }
}
