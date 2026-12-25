/** Who may call what: contract.md, section 9, row by row, and testing.md, section 9.1. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { opIds, OPS, type Input, type Op } from "../src/api/ops";
import { hash, secret } from "../src/server/auth";
import { enter } from "../src/server/ops/channel";
import { post } from "../src/server/ops/message";
import { addChannel } from "../src/server/store/channels";
import { addIncoming } from "../src/server/store/events";
import { addInvite, addReset, addUser } from "../src/server/store/people";
import { attach, addFile } from "../src/server/store/files";
import { KEYS } from "./samples";
import { type Client, type Failed, NOW, PASSWORD, TestServer } from "./server";

/** Who may, when nothing is said of the thing itself. */
type Rule =
  | "anyone" | "signed in" | "a person" | "an admin" | "a session" | "an admin with a session"
  /** Everyone in the channel, bots too. No admin more. */
  | "who is in"
  /** A public channel everyone, a private one who is in it. */
  | "who can read"
  | "an admin who can read" | "its author" | "its author or an admin" | "its creator or an admin";
/** What an operation may be about, new for every call: the author made all of it, and Inside and the bot are in the channel too. */
type Thing = { n: number; caller: Client; channel: number; message: number; file: number; person: Client; /** Somebody else who is in the channel. */ mate: number; link: string; reset: string; webhook: number; token: number; session: number; invite: number };

/** A new operation without a line here does not compile: say who may call it, from contract.md. */
const MATRIX: { [O in Op]: [Rule, (at: Thing) => Input<O>] } = {
  "server.info": ["anyone", () => ({})],
  "setup.complete": ["anyone", () => ({ token: "x", workspace_name: "x", handle: "x", name: "x", password: PASSWORD })],

  "auth.login": ["anyone", ({ person }) => ({ handle: person.handle, password: PASSWORD })],
  "auth.logout": ["a session", () => ({})],
  "auth.sessions": ["signed in", () => ({})],
  "auth.revoke_session": ["signed in", ({ session }) => ({ session_id: session })],
  "auth.change_password": ["a person", () => ({ current: PASSWORD, new: PASSWORD })],
  "auth.reset_password": ["anyone", ({ reset }) => ({ token: reset, password: PASSWORD })],

  "invite.create": ["a session", () => ({})],
  "invite.list": ["signed in", () => ({})],
  "invite.revoke": ["signed in", ({ invite }) => ({ invite_id: invite })],
  "invite.show": ["anyone", ({ link }) => ({ token: link })],
  "invite.accept": ["anyone", ({ link, n }) => ({ token: link, handle: `new-${n}`, name: "New", password: PASSWORD })],

  "client.boot": ["signed in", () => ({})],
  "event.list": ["signed in", () => ({})],
  "workspace.update": ["an admin", ({ n }) => ({ name: `Harbour ${n}` })],

  "user.list": ["signed in", () => ({})],
  "user.show": ["signed in", ({ person }) => ({ user: person.id })],
  "user.update": ["signed in", ({ n }) => ({ status: `At the workshop ${n}` })],
  "user.set_role": ["an admin with a session", ({ person }) => ({ user: person.id, role: "admin" })],
  "user.deactivate": ["an admin", ({ person }) => ({ user: person.id })],
  "user.reactivate": ["an admin", ({ person }) => ({ user: person.id })],
  "user.reset_link": ["an admin with a session", ({ person }) => ({ user: person.id })],
  "user.create_bot": ["an admin", ({ n }) => ({ handle: `robot-${n}`, name: "Robot" })],

  "token.create": ["a session", () => ({ name: "x" })],
  "token.list": ["signed in", () => ({})],
  "token.revoke": ["signed in", ({ token }) => ({ token_id: token })],

  "channel.create": ["signed in", ({ n }) => ({ name: `made-${n}` })],
  "channel.list": ["signed in", () => ({})],
  "channel.show": ["who can read", ({ channel }) => ({ channel })],
  "channel.update": ["who is in", ({ channel }) => ({ channel, topic: "News" })],
  "channel.archive": ["its creator or an admin", ({ channel }) => ({ channel })],
  "channel.unarchive": ["an admin who can read", ({ channel }) => ({ channel })],
  "channel.join": ["who can read", ({ channel }) => ({ channel })],
  "channel.leave": ["who can read", ({ channel }) => ({ channel })],
  "channel.members": ["who can read", ({ channel }) => ({ channel })],
  "channel.add_member": ["who is in", ({ channel, person }) => ({ channel, user: person.id })],
  "channel.remove_member": ["its creator or an admin", ({ channel, mate }) => ({ channel, user: mate })],
  "channel.mark_read": ["who is in", ({ channel }) => ({ channel })],
  "channel.set_notify": ["who is in", ({ channel }) => ({ channel, notify: "none" })],

  "dm.open": ["signed in", ({ person }) => ({ users: [person.id] })],

  "message.send": ["who is in", ({ channel }) => ({ channel, text: "Hello" })],
  "message.list": ["who can read", ({ channel }) => ({ channel })],
  "message.show": ["who can read", ({ message }) => ({ message_id: message })],
  "message.edit": ["its author", ({ message }) => ({ message_id: message, text: "Better" })],
  "message.delete": ["its author or an admin", ({ message }) => ({ message_id: message })],
  "message.react": ["who is in", ({ message }) => ({ message_id: message, emoji: "🎉" })],
  "message.unreact": ["who is in", ({ message }) => ({ message_id: message, emoji: "🎉" })],

  "search.messages": ["who can read", ({ channel }) => ({ query: "x", channel })],

  "file.show": ["who can read", ({ file }) => ({ file_id: file })],
  "file.delete": ["its author or an admin", ({ file }) => ({ file_id: file })],

  "typing.start": ["who is in", ({ channel }) => ({ channel })],
  "presence.set": ["a person", () => ({ state: "active" })],

  "push.key": ["signed in", () => ({})],
  "push.subscribe": ["a session", ({ n }) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, ...KEYS })],
  "push.unsubscribe": ["signed in", ({ n }) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}` })],

  "webhook.create": ["an admin with a session", () => ({ kind: "outgoing", url: "http://127.0.0.1:9/" })],
  "webhook.list": ["an admin", () => ({})],
  "webhook.delete": ["an admin", ({ webhook }) => ({ webhook_id: webhook })],
};
const ABOUT_A_CHANNEL: Rule[] = ["who is in", "who can read", "an admin who can read", "its author", "its author or an admin", "its creator or an admin"];

const CALLERS = ["nobody", "gone", "outsider", "inside", "author", "bot", "admin", "owner", "author's token", "admin's token"] as const;
type Who = (typeof CALLERS)[number];
type Says = "yes" | readonly [status: number, words: string];
const SIGN_IN = [401, "Sign in to go on."] as const, ADMINS = [403, "Only an admin can do this"] as const, NO_BOT = [403, "A bot cannot do this."] as const;
const BROWSER = [403, "Sign in with a browser to do this."] as const, JOIN = [403, "Join #"] as const, HIDDEN = [404, ""] as const;

function says(rule: Rule, who: Who, isPrivate: boolean): Says {
  const token = who.endsWith("token") || who === "bot", isAdmin = who.startsWith("admin") || who === "owner", isAuthor = who.startsWith("author"), isIn = isAuthor || who === "inside" || who === "bot";
  if (rule === "anyone") return "yes";
  if (who === "nobody" || who === "gone") return SIGN_IN;
  if (rule.startsWith("an admin") && !isAdmin) return ADMINS; // before anything is said of the thing
  if (rule === "a person" && who === "bot") return NO_BOT;
  if (rule.endsWith("a session") && token) return BROWSER;
  if (!ABOUT_A_CHANNEL.includes(rule)) return "yes";
  if (isPrivate && !isIn) return HIDDEN;
  if (rule === "who is in" || rule === "its author") return !isIn ? JOIN : rule === "its author" && !isAuthor ? [403, "Only its author can edit a message."] : "yes";
  if (rule === "its author or an admin") return isAuthor || isAdmin ? "yes" : [403, "Only "];
  if (rule === "its creator or an admin") return isAuthor || isAdmin ? "yes" : [403, "Only an admin can do this, or the person who made #"];
  return "yes";
}

let server: TestServer, people: Record<Who, Client>;
beforeAll(async () => {
  server = await TestServer.start({ demo: true });
  const owner = server.person("owner"), admin = server.person("admin", "admin"), author = server.person("author"), gone = server.person("gone"), bot = server.bot("bot", owner);
  await owner.call("user.deactivate", { user: "gone" });
  people = { nobody: server.nobody(), gone, outsider: server.person("outsider"), inside: server.person("inside"), author, bot, admin, owner, "author's token": server.token(author, author), "admin's token": server.token(admin, admin) };
  // The first call with a token notes when: after it, a refusal writes nothing at all.
  for (const one of [bot, people["author's token"], people["admin's token"]]) await one.call("client.boot");
});
afterAll(() => server.stop());

const app = () => server.app;
/** How many rows were ever written. */
const written = () => app().store.read((tx) => tx.one<{ n: number }>("SELECT total_changes() AS n")!.n);
let n = 0;
function thing(who: Who, isPrivate: boolean): Thing {
  n++;
  const { author, inside, bot, owner } = people, caller = people[who], me = caller.id || author.id;
  const person = server.person(`person-${n}`), link = secret(), reset = secret(), sha256 = "0".repeat(64);
  const made = app().store.write((tx) => {
    for (const table of ["invites", "webhooks", "tokens WHERE name = 'x'"]) tx.run(`DELETE FROM ${table}`); // there may be only so many
    const channel = addChannel(tx, isPrivate ? "private" : "public", `plans-${n}`, "", author.id);
    for (const { id } of [author, inside, bot]) enter(tx, channel, id, author.id);
    addInvite(tx, hash(link), author.id, NOW + 1000, 1);
    addReset(tx, hash(reset), person.id, null);
    const hook = addUser(tx, { kind: "bot", handle: `hook-${n}`, name: "Hook" });
    const one = (sql: string) => tx.one<{ id: number }>(sql, me)!.id;
    tx.run("INSERT INTO sessions (user_id, hash, created_at, last_used_at) VALUES (?, ?, 1, ?)", me, hash(secret()), NOW - 1);
    return {
      channel, webhook: addIncoming(tx, "Hook", channel, hook, hash(secret()), owner.id).id, invite: addInvite(tx, hash(secret()), me, NOW + 1000, 1).id,
      token: tx.add("INSERT INTO tokens (user_id, name, hash, created_by, created_at) VALUES (?1, 'x', ?2, ?1, 1)", me, hash(secret())),
      session: one("SELECT max(id) AS id FROM sessions WHERE user_id = ?"),
    };
  });
  const message = post(app(), { channel: made.channel, user: author.id, text: "Hello" }).id;
  const file = app().store.write((tx) => {
    const { id } = addFile(tx, { user_id: author.id, name: "a.txt", type: "text/plain", size: 1, sha256, width: null, height: null });
    attach(tx, id, message);
    return id;
  });
  return { n, caller, person, mate: (caller === bot ? inside : bot).id, link, reset, message, file, ...made };
}
/** In a browser of its own: what this does may sign it out. */
const fresh = (who: Who) => (people[who].headers.cookie && who !== "gone" ? server.session(people[who]) : people[who]);
/** What a refusal says. It changes nothing. */
async function refused(who: Client, op: Op, input: unknown): Promise<Failed> {
  const before = written(), failed = await who.fails(op, input);
  expect([op, "wrote", written() - before]).toEqual([op, "wrote", 0]);
  return failed;
}
const CODES = { 401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict" } as Record<number, string>;

describe.each(opIds)("%s", (op) => {
  const [rule, input] = MATRIX[op] as [Rule, (at: Thing) => Record<string, unknown>];
  test(`is for ${rule}`, async () => {
    expect([op, OPS[op].who, OPS[op].session]).toEqual([op, rule === "anyone" ? "anyone" : rule.startsWith("an admin") ? "admin" : "member", rule.endsWith("a session")]);
    for (const isPrivate of ABOUT_A_CHANNEL.includes(rule) ? [false, true] : [false]) {
      for (const who of CALLERS) {
        const caller = fresh(who), at = thing(who, isPrivate), given = input(at), where = `${op} as ${who}${isPrivate ? ", in a private channel" : ""}`;
        const wanted = op === "setup.complete" ? ([409, "moot is already set up."] as const) : says(rule, who, isPrivate);
        if (wanted === "yes") {
          const answer = await caller.raw(op, given);
          expect([where, answer.status, answer.status === 200 ? "" : await answer.text()]).toEqual([where, 200, ""]);
          continue;
        }
        const failed = await refused(caller, op, given), [status, words] = wanted;
        expect([where, failed.status, failed.code as string, failed.message]).toEqual([where, status, CODES[status]!, expect.stringContaining(words)]);
        if (wanted !== HIDDEN) continue;
        // The same words as for one that does not exist.
        const none = Object.fromEntries(Object.entries(given).map(([name, value]) => [name, ["channel", "message_id", "file_id"].includes(name) ? 999_999 : value]));
        expect([where, failed]).toEqual([where, await refused(caller, op, none)]);
      }
    }
  });
});

describe("what is somebody's own", () => {
  /** Ada owns it all, Cleo is an admin, Ben and Dan are members. */
  async function team() {
    const server = await TestServer.start({ demo: true }), owner = server.person("ada");
    return { server, owner, admin: server.person("cleo", "admin"), ben: server.person("ben"), dan: server.person("dan"), bot: server.bot("robot", owner), [Symbol.asyncDispose]: () => server.stop() };
  }
  const code = async (asked: Promise<Failed>) => (await asked).code;

  test("sessions: nobody else's, not even for an admin", async () => {
    await using all = await team();
    const theirs = (await all.ben.call("auth.sessions")).items[0]!.id;
    for (const one of [all.dan, all.admin, all.owner, all.bot]) expect(await one.fails("auth.revoke_session", { session_id: theirs })).toEqual(await one.fails("auth.revoke_session", { session_id: 999 }));
    expect((await all.bot.call("auth.sessions")).items).toEqual([]);
    await all.ben.call("auth.revoke_session", { session_id: theirs });
    expect(await code(all.ben.fails("client.boot"))).toBe("unauthorized");
  });
  test("tokens: an admin a bot's too, and never those of the bot of a webhook", async () => {
    await using all = await team();
    const { ben, dan, admin, owner } = all, { token } = await ben.call("token.create", { name: "Laptop" });
    for (const one of [dan, admin, owner, all.bot]) {
      expect(await one.fails("token.revoke", { token_id: token.id })).toEqual(await one.fails("token.revoke", { token_id: 999 }));
      expect(await code(one.fails("token.list", { user: "ben" }))).toBe("forbidden");
    }
    for (const one of [admin, owner]) expect(await code(one.fails("token.create", { name: "x", user: "ben" }))).toBe("forbidden");
    expect(await code(ben.fails("token.create", { name: "x", user: "robot" }))).toBe("forbidden");
    expect(await code(ben.fails("token.list", { user: "robot" }))).toBe("forbidden");
    const { token: made } = await admin.call("token.create", { name: "x", user: "robot" });
    expect(await code(ben.fails("token.revoke", { token_id: made.id }))).toBe("not_found");
    expect((await owner.call("token.list", { user: "robot" })).count).toBe(2);
    await owner.call("token.revoke", { token_id: made.id });
    const hook = await admin.call("webhook.create", { kind: "incoming", name: "Builds", channel: "general" });
    expect(await admin.fails("token.create", { name: "x", user: hook.webhook.user_id! })).toMatchObject({ code: "invalid", message: "A webhook’s bot has no tokens." });
    await ben.call("token.revoke", { token_id: token.id });
  });
  test("invites: an admin everybody's", async () => {
    await using all = await team();
    const make = async (by: Client) => (await by.call("invite.create", {})).invite.id, bens = await make(all.ben), cleos = await make(all.admin);
    const seen = async (one: Client) => (await one.call("invite.list")).items.map(({ id }) => id);
    expect([await seen(all.ben), await seen(all.dan), await seen(all.admin), await seen(all.owner), await seen(all.bot)]).toEqual([[bens], [], [cleos, bens], [cleos, bens], []]);
    for (const one of [all.dan, all.bot]) expect(await one.fails("invite.revoke", { invite_id: bens })).toEqual(await one.fails("invite.revoke", { invite_id: 999 }));
    expect(await code(all.ben.fails("invite.revoke", { invite_id: cleos }))).toBe("not_found");
    await all.ben.call("invite.revoke", { invite_id: bens });
    await all.owner.call("invite.revoke", { invite_id: cleos });
    // A reset link is none of these.
    await all.owner.call("user.reset_link", { user: "ben" });
    expect(await seen(all.owner)).toEqual([]);
    expect(await code(all.owner.fails("invite.revoke", { invite_id: 3 }))).toBe("not_found");
  });
  test("a profile: an admin a bot's too, nobody another person's", async () => {
    await using all = await team();
    for (const one of [all.dan, all.admin, all.owner, all.bot]) expect(await code(one.fails("user.update", { user: "ben", name: "x" }))).toBe("forbidden");
    expect(await code(all.ben.fails("user.update", { user: "robot", name: "x" }))).toBe("forbidden");
    expect((await all.admin.call("user.update", { user: "robot", name: "Robbie" })).user.name).toBe("Robbie");
    expect((await all.bot.call("user.update", { name: "Robot" })).user.name).toBe("Robot");
  });
  test("files: a loose one its uploader's only, a picture everybody's to see", async () => {
    await using all = await team();
    const { id } = (await (await all.ben.upload("a.png", Uint8Array.fromHex("89504e470d0a1a0a00"))).json()) as { id: number };
    for (const one of [all.dan, all.admin, all.owner, all.bot]) {
      for (const op of ["file.show", "file.delete"] as const) expect(await one.fails(op, { file_id: id })).toEqual(await one.fails(op, { file_id: 999 }));
      expect((await one.fetch(`/files/${id}/a.png`)).status).toBe(404);
      expect(await code(one.fails("message.send", { channel: "general", files: [id] }))).toBe(one === all.bot ? "forbidden" : "not_found");
      expect(await code(one.fails("user.update", { avatar: id }))).toBe("not_found");
    }
    await all.ben.call("user.update", { avatar: id });
    for (const one of [all.dan, all.bot]) expect([(await one.call("file.show", { file_id: id })).id, (await one.fetch(`/files/${id}/a.png`)).status]).toEqual([id, 200]);
    expect([await code(all.dan.fails("file.delete", { file_id: id })), await code(all.ben.fails("file.delete", { file_id: id }))]).toEqual(["forbidden", "invalid"]);
    expect((await all.server.nobody().fetch(`/files/${id}/a.png`)).status).toBe(401);
  });
  test("an admin does nothing to an owner, and makes none; the last owner stays", async () => {
    await using all = await team();
    for (const [op, input] of [["user.set_role", { role: "member" }], ["user.deactivate", {}], ["user.reactivate", {}], ["user.reset_link", {}]] as const) expect(await all.admin.fails(op, { user: "ada", ...input })).toMatchObject({ status: 403, message: "Only an owner can do this." });
    expect(await code(all.admin.fails("user.set_role", { user: "ben", role: "owner" }))).toBe("forbidden");
    expect(await all.owner.fails("user.set_role", { user: "ada", role: "member" })).toMatchObject({ status: 409, message: "Make someone else an owner first." });
    expect(await code(all.owner.fails("user.deactivate", { user: "ada" }))).toBe("conflict");
    await all.owner.call("user.set_role", { user: "cleo", role: "owner" });
    await all.admin.call("user.set_role", { user: "ada", role: "member" });
    expect(await code(all.owner.fails("webhook.list"))).toBe("forbidden");
  });
  test("an admin who is in a private channel can open it again, and one who is not cannot", async () => {
    await using all = await team();
    await all.ben.call("channel.create", { name: "secret", kind: "private" });
    await all.ben.call("channel.add_member", { channel: "secret", user: "cleo" });
    await all.ben.call("channel.archive", { channel: "secret" });
    expect([await code(all.owner.fails("channel.unarchive", { channel: "secret" })), await code(all.ben.fails("channel.unarchive", { channel: "secret" }))]).toEqual(["not_found", "forbidden"]);
    expect((await all.admin.call("channel.unarchive", { channel: "secret" })).archived_at).toBeNull();
  });
});

test("a private channel leaves no trace for whoever is not in it: every way around the operations", async () => {
  const posted: string[] = [], all = Promise.withResolvers<void>();
  await using receiver = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) { const body = await req.text(); posted.push(body); if (body.includes("The end")) all.resolve(); return new Response(); } });
  await using server = await TestServer.start();
  const owner = server.person("olga"), ada = server.person("ada"), others = [owner, server.person("cleo", "admin"), server.person("ben"), server.bot("robot", owner)];
  await owner.call("webhook.create", { kind: "outgoing", url: receiver.url.href });
  const ears = others.map((one) => one.listen()), hers = ada.listen();
  await Promise.all([...ears, hers].map((one) => one.ready()));

  const { id: channel } = await ada.call("channel.create", { name: "takeover", kind: "private", topic: "Nobody may know" });
  await ada.call("channel.update", { channel, name: "merger", topic: "Still nobody" });
  const file = (await (await ada.upload("nobody.txt", "nobody reads this")).json()) as { id: number };
  const { id } = await ada.call("message.send", { channel, text: "Nobody hears this", files: [file.id] });
  await ada.call("message.send", { channel, text: "Nobody hears this either", thread: id });
  await ada.call("message.react", { message_id: id, emoji: "🤫" });
  await ada.call("message.edit", { message_id: id, text: "Nobody hears this now" });
  await ada.call("channel.set_notify", { channel, notify: "all" });
  await ada.call("typing.start", { channel });
  await ada.call("channel.archive", { channel });
  const dm = await ada.call("dm.open", { users: ["ada"] });
  await ada.call("message.send", { channel: dm.id, text: "Nobody hears my notes" });
  await owner.call("workspace.update", { name: "The end" });

  const end = (frame: { data: { workspace?: { name: string } } }) => frame.data.workspace?.name === "The end";
  await hers.until(end);
  expect(hers.frames.filter(({ type }) => !["ping", "presence"].includes(type)).map(({ type }) => type)).toEqual([
    "channel.created", "member.joined", "read.updated", "channel.updated", "message.created", "message.created", "reaction.added", "message.updated", "notify.updated", "channel.archived", "channel.created", "read.updated", "message.created",
    "workspace.updated",
  ]);
  await all.promise;
  expect(posted.map((body) => (JSON.parse(body) as { type: string }).type)).toEqual(["workspace.updated"]);

  for (const [i, one] of others.entries()) {
    await ears[i]!.until(end);
    const again = one.listen(0);
    await again.ready();
    const asked = await Promise.all([
      one.call("client.boot"), one.call("event.list", { since: 0, limit: 500 }), one.call("channel.list", { archived: true }), one.call("search.messages", { query: "nobody" }), one.call("user.list"),
      one.fetch(`/files/${file.id}/x`).then((answer) => answer.text()),
      one === others[3] && one.fetch("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_messages", arguments: { query: "nobody" } } }) }).then((answer) => answer.json()),
    ]);
    expect(ears[i]!.frames.filter(({ type }) => !["ping", "presence"].includes(type))).toHaveLength(1);
    for (const word of ["takeover", "merger", "nobody", "🤫", `"channel_id":${channel}`]) expect([one.handle, word, JSON.stringify([asked, ears[i]!.frames, again.frames]).toLowerCase().includes(word)]).toEqual([one.handle, word, false]);
    // Its name is as unknown as its number.
    for (const ref of [channel, "merger", "#merger", dm.id]) for (const op of ["channel.show", "message.list", "channel.join", "channel.leave", "channel.archive", "typing.start"] as const) expect(await one.fails(op, { channel: ref })).toEqual(await one.fails(op, { channel: 999 }));
    expect(await one.fails("message.show", { message_id: id })).toEqual(await one.fails("message.show", { message_id: 999 }));
    expect(await one.fails("search.messages", { query: "nobody", channel: "merger" })).toEqual(await one.fails("search.messages", { query: "nobody", channel: "nothing" }));
  }

  // When she has left it, it is gone for her too: nobody can reach it any more.
  await ada.call("channel.leave", { channel });
  const none = await ada.fails("channel.show", { channel: 999 });
  for (const ref of [channel, "merger"]) for (const op of ["channel.show", "message.list"] as const) expect(await ada.fails(op, { channel: ref })).toEqual(none);
  expect(await ada.fails("message.show", { message_id: id })).toEqual(await ada.fails("message.show", { message_id: 999 }));
  expect((await ada.fetch(`/files/${file.id}/x`)).status).toBe(404);
  expect((await ada.call("search.messages", { query: "hears" })).items.map(({ channel_id }) => channel_id)).toEqual([dm.id]);
  expect(server.logged).toEqual([]);
});

test("a cookie counts only from moot's own pages, and beside a token it does not count at all", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), host = server.url, other = "http://attacker.example", site = "sec-fetch-site";
  const { origin: _, ...cookie } = ada.headers, token = server.token(ada, ada).headers;
  const cases: [headers: Record<string, string>, may: boolean][] = [
    [cookie, false], [{ ...cookie, origin: other }, false], [{ ...cookie, origin: "http://127.0.0.1:1" }, false], [{ ...cookie, origin: "null" }, false], [{ ...cookie, origin: other, [site]: "same-origin" }, false],
    [{ ...cookie, origin: host, [site]: "same-site" }, false], [{ ...cookie, [site]: "cross-site" }, false], [{ ...cookie, [site]: "none" }, false],
    // Browsers leave `Sec-Fetch-Site` out on plain HTTP away from localhost.
    [{ ...cookie, origin: host }, true], [{ ...cookie, origin: host, [site]: "same-origin" }, true], [{ ...cookie, [site]: "same-origin" }, true],
    // TLS ends at the proxy in front, so the scheme may differ.
    [{ ...cookie, origin: host.replace("http", "https") }, true],
    // No page can send a token that it does not have.
    [token, true], [{ ...token, origin: other, [site]: "cross-site" }, true], [{ ...token, ...cookie, origin: other }, true],
  ];
  const upgrade = { connection: "upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };
  for (const [headers, may] of cases) {
    const from = (at: string, init: RequestInit) => fetch(host + at, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
    const asked = [
      await from("/api/v1/server.info", { method: "POST", headers: { "content-type": "application/json" } }), await from("/api/v1/channel.create", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
      await from("/api/v1/files?name=a", { method: "POST", body: "a" }), await from("/api/v1/events", { headers: upgrade }),
    ];
    expect([headers, ...asked.map(({ status }) => status)]).toEqual([headers, ...(may ? [200, 400, 200, 101] : [403, 403, 403, 403])]);
    if (!may) for (const answer of asked) expect(await answer.json()).toEqual({ error: { code: "forbidden", message: "This request came from another site.", field: null, retry_after: null } });
    // A picture on plain HTTP comes with neither header.
    expect((await from("/files/1/a", {})).status).toBe(may ? 200 : 404);
  }
  // A cookie's value is no token, and a token no cookie.
  const value = cookie.cookie!.split("=")[1]!;
  const wrong: Record<string, string>[] = [{ authorization: `Bearer ${value}` }, { ...ada.headers, authorization: "Bearer " }, { origin: host, cookie: `moot_session=${token.authorization!.slice(7)}` }, { origin: host, cookie: `other=${value}` }, { authorization: token.authorization!.replace("Bearer", "Basic") }];
  for (const headers of wrong)
    expect((await fetch(`${host}/api/v1/client.boot`, { method: "POST", headers: { "content-type": "application/json", ...headers } })).status).toBe(401);
});
