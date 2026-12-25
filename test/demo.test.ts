/** The made-up team of `moot serve --demo`: what testing.md, section 5, says that it holds, and the screens and the tests in the browser count on. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Channel, Message } from "../src/api/types";
import { fill, parse } from "../src/server/demo";
import { type Client, NOW, TestServer } from "./server";

const HOUR = 3_600_000, DAY = 24 * HOUR, LONG = "customer-support-and-warranty-claims-europe-2026";
const [MIA, TOM, PRIYA, JONAS, , , LUCIA, , , MAXIMILIANE, NOOR, BOT] = Array.from({ length: 12 }, (_, i) => i + 1) as [number, number, number, number, number, number, number, number, number, number, number, number];

let server: TestServer, mia: Client;
async function signIn(on: TestServer, handle: string) {
  const answer = await on.nobody().raw("auth.login", { handle, password: "demo-team" });
  expect(answer.status, handle).toBe(200);
  const who = on.nobody();
  who.headers = { ...who.headers, cookie: answer.headers.get("set-cookie")!.split(";")[0]! };
  return who;
}
async function filled() { const server = await TestServer.start({ demo: true }); await fill(server.app); return server; }
/** All of a conversation, or of a thread in it. */
async function all(channel: number | string, thread?: number, who = mia): Promise<Message[]> {
  const items: Message[] = [];
  for (let before: number | undefined; ;) {
    const page = await who.call("message.list", { channel, limit: 200, ...(thread === undefined ? {} : { thread }), ...(before === undefined ? {} : { before }) });
    items.unshift(...page.items);
    if (!page.has_older) return items;
    before = page.items[0]!.id;
  }
}
const mine = async () => new Map((await mia.call("client.boot")).channels.map((channel) => [channel.name ?? channel.member_ids!.filter((id) => id !== MIA).join(), channel]));
const chars = (text: string) => [...text].length;

beforeAll(async () => { server = await filled(); mia = await signIn(server, "mia"); });
afterAll(() => server.stop());

test("the team", async () => {
  const { me, users, workspace, active_user_ids } = await mia.call("client.boot");
  expect(users.map(({ handle, name, kind, role, status, deactivated_at }) => [handle, name, kind, role, status, deactivated_at !== null].join("|"))).toEqual([
    "mia|Mia Larsen|human|owner||false", "tom|Tom Becker|human|admin||false", "priya|Priya Nair|human|member|At the workshop|false", "jonas|Jonas Weber|human|member||false",
    "aiko|Aiko Tanaka 田中愛子|human|member||false", "sam|Sam O'Neill|human|member||false", "lucia|Lucía Fernández|human|member||false", "omar|عمر حداد|human|member||false",
    "lee|Lee|human|member||false", "maximiliane-hohenberg|Maximiliane von Hohenberg-Lichtenstein|human|member||false", "noor|Noor de Vries|human|member||true", "workshop-bot|Workshop bot|bot|member||false",
  ]);
  expect([me.user.id, workspace.name, workspace.created_at]).toEqual([MIA, "Harbour Bikes", NOW - 300 * DAY]);
  expect(active_user_ids).toEqual([TOM, PRIYA]);
  expect(users.filter(({ avatar_url }) => avatar_url !== null).map(({ id }) => id)).toEqual([MIA, TOM, PRIYA, JONAS]);
  for (const { avatar_url } of users) if (avatar_url) expect((await mia.fetch(avatar_url)).headers.get("content-type")).toBe("image/png");
  await signIn(server, "priya");
  expect((await server.nobody().fails("auth.login", { handle: "noor", password: "demo-team" })).code).toBe("forbidden");
});

test("the channels, and what is new in them for Mia", async () => {
  const { items } = await mia.call("channel.list", { archived: true });
  const row = ({ name, kind, member_count, me, archived_at }: Channel) => [name, kind, member_count, me !== undefined, archived_at !== null].join(" ");
  // In the order in which they were made. Noor is not counted.
  expect(items.filter(({ kind }) => kind !== "dm").map(row)).toEqual([
    "general public 11 true false", "workshop public 7 true false", "website public 5 true false", "summer-fair-2025 public 4 true true", "deploys public 5 true false", "random public 11 true false",
    "money private 3 true false", "photography public 3 false false", `${LONG} public 4 true false`, "ideas public 3 true false",
  ]);
  expect(items[0]!.topic).not.toBe("");
  const counts = Object.fromEntries([...await mine()].map(([name, { me }]) => [name, [me!.unread_count, me!.mention_count, me!.notify]]));
  expect(counts).toEqual({
    general: [0, 0, null], workshop: [0, 0, null], website: [3, 1, null], "summer-fair-2025": [0, 0, null], deploys: [100, 0, null], random: [8, 0, "none"], money: [0, 0, null], [LONG]: [0, 0, null], ideas: [0, 0, null],
    [TOM]: [1, 1, null], [`${PRIYA},${JONAS}`]: [0, 0, null], [MAXIMILIANE]: [0, 0, null], [NOOR]: [0, 0, null],
  });
  // The count stops at 100.
  const { id, me } = (await mine()).get("deploys")!, news = (await all(id)).filter((message) => message.id > me!.last_read_id);
  expect([news.length, new Set(news.map(({ user_id }) => user_id))]).toEqual([128, new Set([BOT])]);
  // Whoever is not in `#money` does not know of it, an admin of the server or not.
  const jonas = await signIn(server, "jonas");
  expect((await jonas.call("channel.list", { archived: true })).items.some(({ name }) => name === "money")).toBeFalse();
  expect((await all("money")).map(({ user_id }) => user_id)).toContain(LUCIA);
});

test("#general: 240 messages over nine days, and one of each kind among the newest 60", async () => {
  const general = await all("general"), newest = general.slice(-60), has = (what: string, fits: (message: Message) => boolean) => expect(newest.filter(fits).length, what).toBeGreaterThan(0);
  expect(general).toHaveLength(240);
  expect(Math.floor((NOW - general[0]!.created_at) / DAY)).toBe(8);
  has("a link of 300 characters", ({ text }) => text.split(/\s+/).some((word) => word.startsWith("https://") && word.length === 300));
  has("only emoji", ({ text }) => /^\p{RGI_Emoji}+$/v.test(text));
  has("one of 3 000 characters", ({ text }) => chars(text) >= 3000 && chars(text) < 3100);
  has("Japanese", ({ text }) => text.includes("の"));
  has("Arabic", ({ text }) => text.includes("ا"));
  has("a script", ({ text }) => text.includes("<script>alert(1)</script>"));
  has("one that is for Mia", ({ text, mentions }) => text.includes("@mia") && mentions.includes(MIA));
  has("one that is for Tom", ({ text, mentions }) => text.includes("@tom") && mentions.includes(TOM));
  has("an edited one", ({ edited_at }) => edited_at !== null);
  has("one of Noor’s", ({ user_id }) => user_id === NOOR);
  has("every mark", ({ text }) => ["\n# ", "**", "*almost*", "~~", "`HB-200`", "\n```\n", "\n> ", "\n- ", "\n1. ", "](https://", "\n|---"].every((mark) => `\n${text}`.includes(mark)));
  expect(newest.filter(({ user_id, created_at }, i) => newest[i - 1]?.user_id === user_id && created_at - newest[i - 1]!.created_at < 300_000).length, "several in a row by one person").toBeGreaterThan(2);
  expect(new Set(newest.map(({ created_at }) => new Date(created_at).toDateString())).size, "a day line").toBeGreaterThan(1);

  const loved = newest.filter(({ reactions }) => reactions.length === 12);
  expect(loved.map(({ user_id, reactions }) => [user_id, reactions.filter(({ user_ids }) => user_ids.includes(MIA)).length])).toEqual([[NOOR, 2]]);
  const threads = general.filter(({ reply_count }) => reply_count > 0);
  expect(threads.map(({ reply_count, deleted_at, text }) => [reply_count, deleted_at !== null, text !== ""])).toEqual([[14, false, true], [2, true, false], [1, false, true]]);
  expect(threads.every(({ id }) => newest.some((message) => message.id === id))).toBeTrue();
  expect(threads[0]!.user_id).toBe(MIA);
  for (const { id, reply_count } of threads) expect(await all("general", id)).toHaveLength(reply_count);
});

test("the other conversations", async () => {
  const code = (await all("website")).map(({ text }) => /```js\n([^]*?)\n```/.exec(text)?.[1]).find(Boolean)!.split("\n");
  expect([code.length, Math.max(...code.map(chars))]).toEqual([20, 140]);
  expect((await all("website")).slice(-3).map(({ mentions }) => mentions)).toEqual([[], [MIA], []]);

  const pictures = (await all("workshop")).filter(({ files }) => files.length), shapes = pictures.map(({ files }) => files.map(({ width, height }) => width! / height!));
  expect(shapes.map((all) => all.length).sort()).toEqual([1, 1, 1, 4]);
  expect(shapes.flat().filter((shape) => shape > 1.7 && shape < 2)).toHaveLength(1);
  expect(shapes.flat().filter((shape) => shape < 0.6)).toHaveLength(1);
  expect(pictures.flatMap(({ files }) => files).filter(({ width, height }) => width === 4000 && height === 300)).toHaveLength(1);

  const direct = await mine(), files = async (id: number) => (await all(id)).flatMap(({ files }) => files);
  expect((await files(direct.get(String(TOM))!.id)).map(({ name, type }) => [name.split(".")[1], type])).toEqual([["pdf", "application/pdf"], ["zip", "application/zip"], ["wav", "audio/wav"]]);
  expect((await files(direct.get(String(MAXIMILIANE))!.id)).map(({ name }) => chars(name))).toEqual([120]);
  expect((await all(direct.get(String(NOOR))!.id)).length).toBeGreaterThan(0);
  expect(new Set((await all(direct.get(`${PRIYA},${JONAS}`)!.id)).map(({ user_id }) => user_id))).toEqual(new Set([MIA, PRIYA, JONAS]));

  expect(await all("ideas")).toEqual([]);
  expect(await all("summer-fair-2025")).toHaveLength(12);
  expect((await all("photography")).length).toBeGreaterThan(0);

  const { items: frames } = await mia.call("search.messages", { query: "frame", limit: 100 });
  expect(frames.length).toBeGreaterThanOrEqual(5);
  expect(new Set(frames.map(({ channel_id }) => channel_id)).size).toBeGreaterThanOrEqual(3);
  expect(frames.some(({ user_id, created_at }) => user_id === TOM && created_at > NOW - 30 * DAY)).toBeTrue();
});

test("every file is whole, and all of them are small", async () => {
  const messages = (await Promise.all([...(await mine()).values()].map(({ id }) => all(id)))).flat(), files = messages.flatMap(({ files }) => files);
  let size = 0;
  for (const { url, size: said, type } of files) {
    const answer = await mia.fetch(url), bytes = await answer.bytes();
    expect([answer.status, bytes.length]).toEqual([200, said]);
    if (type === "image/png") expect(Buffer.from(bytes.slice(-8)).toString("latin1", 0, 4)).toBe("IEND");
    size += bytes.length;
  }
  expect(size).toBeLessThan(480_000); // and the four faces: under 500 KB in all
});

test("invites, webhooks, tokens and sessions", async () => {
  const { items: invites } = await mia.call("invite.list");
  expect(invites.map(({ created_by, created_at, expires_at, max_uses }) => [created_by, created_at - NOW, expires_at - NOW, max_uses])).toEqual([[PRIYA, -3 * HOUR, 21 * HOUR, 1], [TOM, -DAY, 6 * DAY, 10]]);
  const { items: hooks } = await mia.call("webhook.list");
  expect(hooks.map(({ kind, name, user_id, created_by }) => [kind, name, user_id, created_by])).toEqual([["incoming", "Workshop bot", BOT, TOM], ["outgoing", "Stock counter", null, MIA]]);
  const { items: tokens } = await mia.call("token.list", {});
  expect(tokens.map(({ last_used_at }) => last_used_at !== null)).toEqual([true, false]);
  const { items: sessions } = await mia.call("auth.sessions");
  expect(sessions.filter(({ current }) => !current).map(({ user_agent, last_used_at }) => [/iPhone|Mac|Windows/.exec(user_agent)![0], last_used_at < NOW])).toEqual([["Mac", true], ["iPhone", true], ["Windows", true]]);
});

test("messages are in the order of time, and nobody could see one before it was there", async () => {
  const messages: Message[] = [];
  for (const { id } of (await mine()).values()) for (const root of await all(id)) messages.push(root, ...(root.reply_count ? await all(id, root.id) : []));
  messages.sort((a, b) => a.id - b.id);
  expect(messages.every(({ created_at }, i) => !i || created_at >= messages[i - 1]!.created_at)).toBeTrue();
  expect(messages.every(({ created_at, edited_at, deleted_at }) => created_at < NOW && (edited_at ?? NOW - 1) < NOW && (deleted_at ?? NOW - 1) < NOW)).toBeTrue();
  expect(server.clock.now()).toBe(NOW);
});

test("twice the same, and the real clock runs on", async () => {
  await using other = await filled();
  const [one, two] = [await signIn(server, "sam"), await signIn(other, "sam")];
  const boot = await one.call("client.boot");
  expect(await two.call("client.boot")).toEqual(boot);
  for (const { id } of boot.channels) expect(await all(id, undefined, two)).toEqual(await all(id, undefined, one));

  await using real = await TestServer.start({ demo: true, now: null });
  const before = Date.now();
  await fill(real.app);
  expect(real.clock.isTest).toBeFalse();
  expect(real.clock.now()).toBeGreaterThanOrEqual(before);
});

test("how a file of talk is read", () => {
  expect(parse("1d 02:03 mia One\ntwo\n> not a reply\n^ a.png, b.png = My, own b.png\n+ 0d 00:09 ❤️ tom lee, 🎉 sam\n> 0d 00:08 tom Three\n~ 0d 00:07 Four\nx 0d 00:06\n")).toEqual([
    {
      ago: DAY + 2 * HOUR + 180_000, by: "mia", text: "One\ntwo\n> not a reply", files: [{ file: "a.png", name: "a.png" }, { file: "b.png", name: "My, own b.png" }], deleted: 360_000,
      reactions: [{ ago: 540_000, by: "tom", emoji: "❤️" }, { ago: 540_000, by: "lee", emoji: "❤️" }, { ago: 540_000, by: "sam", emoji: "🎉" }],
    },
    { ago: 480_000, by: "tom", text: "Three", files: [], reactions: [], edit: { ago: 420_000, text: "Four" }, root: expect.objectContaining({ by: "mia" }) },
  ]);
});
