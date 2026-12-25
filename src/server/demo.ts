/** `moot serve --demo`: the Harbour Bikes team, to look at moot with (testing.md, section 5). Nothing is random but secrets, and nothing leaves the server. */
import path from "node:path";
import type { Input, Op, Output } from "../api/ops";
import type { Role } from "../api/types";
import type { App } from "./app";
import { Browser, type Cx, hash, type Key, lookUp } from "./auth";
import { DIRECT, FACES, FILES, TALK } from "./demo/files";
import { Limits } from "./limits";
import { run } from "./run";
import { addChannel, addMember, channelIdsOf } from "./store/channels";
import { addUser, dateWorkspace, nameWorkspace, user } from "./store/people";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** When the team started, before now. */
const TEAM_AGE = 300 * DAY;
const PASSWORD = "demo-team";
/** One for all of them. A cheap one: the password is printed at each start, and Mia signs in three times below. */
const HASH = "$argon2id$v=19$m=8,t=1,p=1$5E14waHK1bymFrTmuAM8AA4VG9gGMoPJ5hhht9OPmrQ$HDwAWEqFcpnOgsAAAQSo0VfkYbFR1NWDFohn1YqHyYo";

const PEOPLE: [handle: string, name: string, role?: Role][] = [
  ["mia", "Mia Larsen", "owner"], ["tom", "Tom Becker", "admin"], ["priya", "Priya Nair"], ["jonas", "Jonas Weber"], ["aiko", "Aiko Tanaka 田中愛子"], ["sam", "Sam O'Neill"],
  ["lucia", "Lucía Fernández"], ["omar", "عمر حداد"], ["lee", "Lee"], ["maximiliane-hohenberg", "Maximiliane von Hohenberg-Lichtenstein"], ["noor", "Noor de Vries"],
];
const BOT = "workshop-bot";
/** Everyone who can still sign in, and the bot. */
const EVERYONE = [...PEOPLE.map(([handle]) => handle).filter((handle) => handle !== "noor"), BOT];
/** How many days ago a channel was made, its name, its topic, and who is in it. The first of them made it. */
const CHANNELS: [days: number, name: string, topic: string, people: string[], kind?: "private"][] = [
  [290, "workshop", "What is on the stand, and photos of it", ["tom", "mia", "priya", "sam", "aiko", "omar", "lee"]],
  [280, "website", "The shop’s pages, prices and texts", ["tom", "mia", "priya", "jonas", "lucia"]],
  [270, "summer-fair-2025", "Our stand at the summer fair", ["priya", "mia", "tom", "sam"]],
  [240, "deploys", "What went live, and when", ["jonas", "mia", "tom", "priya"]], // and the bot, with its webhook
  [230, "random", "Anything that has nothing to do with bikes", EVERYONE],
  [200, "money", "What comes in and what goes out", ["mia", "tom", "lucia"], "private"],
  [90, "photography", "Pictures of bikes, and how to take them", ["aiko", "sam", "priya"]],
  [70, "customer-support-and-warranty-claims-europe-2026", "Claims, returns and spare parts", ["lucia", "mia", "maximiliane-hohenberg", "omar"]],
  [12, "ideas", "", ["priya", "mia", "lee"]],
];
/** Where Mia is signed in: how long ago she did that, and when she last used it. */
const DEVICES: [since: number, used: number, agent: string][] = [
  [80 * DAY, 5 * MINUTE, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36"],
  [34 * DAY, 7 * HOUR + 30 * MINUTE, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"],
  [5 * DAY, 2 * DAY + 4 * HOUR, "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:147.0) Gecko/20100101 Firefox/147.0"],
];
/** The others have read everything up to then, and Mia what is not new for her. */
const READ = 45 * MINUTE;

/** Fills an empty store. The people and `#general` are written straight into it, and everything they do comes from calling operations. */
export async function fill(app: App) {
  const { clock, store } = app, stopped = clock.isTest ? clock.now() : undefined, now = clock.now();
  const team: App = Object.create(app, { limits: { value: new Limits(false) } }); // nobody types this fast
  const deeds: { ago: number; act: () => unknown }[] = [], at = (ago: number, act: () => unknown) => { deeds.push({ ago, act }); };

  const cxOf = (caller: Cx["caller"], agent = ""): Cx => ({ caller, address: "127.0.0.1", browser: new Browser(app, new Headers({ host: "localhost", "user-agent": agent })) });
  const idOf = (handle: string) => store.read((tx) => user(tx, handle).id);
  /** One of them calls this operation, at the time that the clock says. */
  const as = <O extends Op>(handle: string, op: O, input: Input<O>): Promise<Output<O>> => {
    const { id, role, kind } = store.read((tx) => user(tx, handle));
    return run(team, cxOf({ id, role, kind, key: { kind: "session", id: 0 }, used_at: clock.now() }), op, input);
  };
  const upload = async (handle: string, name: string, file: string) => {
    const bytes = await Bun.file(file).bytes(), view = new DataView(bytes.buffer, bytes.byteOffset), side = name.endsWith(".png") ? { width: view.getUint32(16), height: view.getUint32(20) } : {};
    return app.files.add(idOf(handle), name, bytes, { ...side, ...(name.endsWith(".zip") ? { type: "application/zip" } : {}) }).id;
  };

  /** What was said in one conversation. The marks are explained at `parse`. */
  const talk = (channel: () => number | string, text: string) => {
    for (const one of parse(text)) {
      at(one.ago, async () => {
        const all: number[] = [];
        for (const { file, name } of one.files) all.push(await upload(one.by, name, FILES[file]!));
        one.id = (await as(one.by, "message.send", { channel: channel(), text: one.text, files: all, ...(one.root ? { thread: one.root.id! } : {}) })).id;
        if (one.ago < READ && one.by !== "mia") await as(one.by, "channel.mark_read", { channel: channel() });
      });
      for (const { ago, by, emoji } of one.reactions) at(ago, () => as(by, "message.react", { message_id: one.id!, emoji }));
      if (one.edit) { const { ago, text } = one.edit; at(ago, () => as(one.by, "message.edit", { message_id: one.id!, text })); }
      if (one.deleted !== undefined) at(one.deleted, () => as(one.by, "message.delete", { message_id: one.id! }));
    }
  };

  try {
    clock.set(now - TEAM_AGE);
    store.write((tx) => {
      const ids = PEOPLE.map(([handle, name, role]) => addUser(tx, { kind: "human", handle, name, ...(role ? { role } : {}), password: HASH }));
      const general = addChannel(tx, "public", "general", "", ids[0]!);
      nameWorkspace(tx, "Harbour Bikes", general);
      dateWorkspace(tx);
      for (const id of ids) addMember(tx, general, id);
    });
    at(299 * DAY, () => as("mia", "channel.update", { channel: "general", topic: "Who is where, deliveries and visitors. News for everyone at Harbour Bikes." }));
    for (const [handle, file] of Object.entries(FACES)) at(298 * DAY, async () => as(handle, "user.update", { avatar: await upload(handle, `${handle}.png`, file) }));
    for (const [days, name, topic, [maker, ...others], kind] of CHANNELS) {
      at(days * DAY, () => as(maker!, "channel.create", { name, topic, kind: kind ?? "public" }));
      for (const other of others) at(days * DAY, () => (kind || other === BOT ? as(maker!, "channel.add_member", { channel: name, user: other }) : as(other, "channel.join", { channel: name })));
    }
    at(240 * DAY, () => as("tom", "webhook.create", { kind: "incoming", name: "Workshop bot", channel: "deploys" }));
    at(240 * DAY, () => as("tom", "channel.add_member", { channel: "general", user: BOT }));
    at(200 * DAY, () => as("tom", "channel.archive", { channel: "summer-fair-2025" }));
    at(100 * DAY, () => as("mia", "channel.set_notify", { channel: "random", notify: "none" }));
    at(60 * DAY, () => as("mia", "webhook.create", { kind: "outgoing", name: "Stock counter", url: "https://stock.example.com/moot" }));
    at(6 * HOUR + 10 * MINUTE, () => as("priya", "user.update", { status: "At the workshop" }));
    at(DAY, () => as("tom", "invite.create", {}));
    at(3 * HOUR, () => as("priya", "invite.create", { days: 1, max_uses: 1 }));

    for (const [name, text] of Object.entries(TALK)) talk(() => name, text);
    for (const { with: others, talk: text } of DIRECT) {
      let id = 0;
      const [first] = parse(text);
      at(first!.ago, async () => { id = (await as("mia", "dm.open", { users: others })).id; });
      talk(() => id, text);
      at(others[0] === "tom" ? 3 * HOUR : 5 * MINUTE, () => as("mia", "channel.mark_read", { channel: id }));
    }

    // It was the evening of her last day.
    at(21 * HOUR, () => as("mia", "user.deactivate", { user: "noor" }));

    // Up to where Mia has read. What comes after it is new.
    for (const [channel, ago] of [
      ["general", 5 * MINUTE], ["workshop", 5 * MINUTE], ["money", 5 * MINUTE], ["customer-support-and-warranty-claims-europe-2026", 5 * MINUTE], ["summer-fair-2025", 199 * DAY],
      ["website", HOUR], ["random", 6 * DAY], ["deploys", 111 * DAY + 22 * HOUR],
    ] as const) at(ago, () => as("mia", "channel.mark_read", { channel }));
    for (const [handle] of PEOPLE) {
      if (handle !== "mia" && handle !== "noor") at(READ, async () => { for (const channel of store.read((tx) => channelIdsOf(tx, user(tx, handle).id))) await as(handle, "channel.mark_read", { channel }); });
    }

    // What Mia signs in with: the browsers, and two programs.
    const use = (key: Key, agent?: string) => run(team, cxOf(lookUp(app, key), agent), "client.boot", {});
    for (const [since, used, agent] of DEVICES) {
      let key: Key;
      at(since, async () => {
        const cx = cxOf(undefined, agent);
        await run(team, cx, "auth.login", { handle: "mia", password: PASSWORD });
        key = { kind: "session", hash: hash(/=([^;]*)/.exec(cx.browser.cookie!)![1]!) };
      });
      at(used, () => use(key, agent));
    }
    let cli: Key;
    at(40 * DAY, async () => { cli = { kind: "token", hash: hash((await as("mia", "token.create", { name: "CLI on mias-laptop" })).secret) }; });
    at(6 * HOUR + 30 * MINUTE, () => use(cli));
    at(18 * DAY, () => as("mia", "token.create", { name: "Label printer" }));

    // In the order in which it happened: the ids of the messages are their order too.
    for (const { ago, act } of deeds.sort((a, b) => b.ago - a.ago)) {
      clock.set(now - ago);
      await act();
    }
  } finally { clock.set(stopped); }
  app.presence.pin([idOf("tom"), idOf("priya")]);
}

type Said = {
  ago: number; by: string; text: string; root?: Said; files: { file: string; name: string }[]; reactions: { ago: number; by: string; emoji: string }[];
  edit?: { ago: number; text: string }; deleted?: number;
  /** Once it is sent. */
  id?: number;
};
/**
 * The messages of a file. One starts with a line such as `8d 05:18 tom Morning everyone.`: 8 days, 5 hours and 18 minutes ago. What follows it:
 * - `> 8d 05:10 mia Morning!` is a reply in its thread.
 * - `+ 8d 05:09 ❤️ mia lee, 🎉 sam`: they reacted.
 * - `^ plan.pdf, wheel.png = My first wheel.png`: files, the last one with another name.
 * - `~ 8d 05:17 Good morning.`: its author made this of it. `x 8d 05:16`: the author of the message above it all deleted that one.
 *
 * Any other line is the next one of the same message.
 */
export function parse(text: string): Said[] {
  const all: Said[] = [];
  let root: Said | undefined;
  for (const line of text.trimEnd().split("\n")) {
    const last = all.at(-1), [, mark, days, hours, minutes, rest = ""] = /^(?:([>+~x]) )?(\d+)d (\d\d):(\d\d)(?: (.*))?$/.exec(line) ?? [];
    const ago = Number(days) * DAY + Number(hours) * HOUR + Number(minutes) * MINUTE;
    if (line.startsWith("^ ")) {
      for (const one of line.slice(2).split(/, (?=[\w-]+\.\w+(?:,| =|$))/)) { const [file, name = path.basename(file!)] = one.split(" = "); last!.files.push({ file: file!, name }); }
    } else if (days === undefined) last!.text += `\n${line}`;
    else if (mark === "+") for (const one of rest.split(", ")) { const [emoji, ...who] = one.split(" "); for (const by of who) last!.reactions.push({ ago, by, emoji: emoji! }); }
    else if (mark === "~") last!.edit = { ago, text: rest };
    else if (mark === "x") root!.deleted = ago;
    else {
      const [, by, words] = /^(\S+) (.*)$/.exec(rest)!, one: Said = { ago, by: by!, text: words!, files: [], reactions: [], ...(mark ? { root: root! } : {}) };
      if (!mark) root = one;
      all.push(one);
    }
  }
  return all;
}
