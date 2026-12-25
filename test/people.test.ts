/** The workspace and its people: invites, profiles, roles, bots and their tokens, who is there, and what a client starts with. contract.md, sections 4 and 6. */
import { afterEach, expect, jest, spyOn, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { hash } from "../src/server/auth";
import { newSetupLink } from "../src/server/links";
import { version } from "../src/version";
import { KEYS } from "./samples";
import { type Client, type Failed, NOW, PASSWORD, TestServer } from "./server";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const no = (status: number, code: Failed["code"], message: string, field: string | null = null) => ({ status, code, message, field, retry_after: null });
const OUT = no(401, "unauthorized", "Sign in to go on."), ADMIN = no(403, "forbidden", "Only an admin can do this."), OWNER = no(403, "forbidden", "Only an owner can do this.");
const BROWSER = no(403, "forbidden", "Sign in with a browser to do this."), NOBODY = no(404, "not_found", "That person doesn’t exist.");
const SIGNED_OUT = { code: 4401, reason: "signed out" };
const list = <T>(items: T[], limit: number) => ({ items, count: items.length, limit, truncated: false, next_cursor: null });
const handles = (all: { items: { handle: string }[] }) => all.items.map(({ handle }) => handle);
const tokenIn = (link: string) => link.split("#")[1]!;
const invited = async (by: Client, input: { days?: number; max_uses?: number } = {}) => tokenIn((await by.call("invite.create", input)).url);
const profile = (id: number, handle: string, more: object = {}) =>
  ({ id, kind: "human", handle, name: handle[0]!.toUpperCase() + handle.slice(1), role: "member", status: "", avatar_url: null, created_at: NOW, deactivated_at: null, ...more });
const listening = async (...all: Client[]) => { const ears = all.map((one) => one.listen()); await Promise.all(ears.map((one) => one.ready())); return ears; };
afterEach(() => { jest.restoreAllMocks(); });
/** Moves the clock that nobody can set: presence counts on it. */
function later() { const real = performance.now.bind(performance); let more = 0; spyOn(performance, "now").mockImplementation(() => real() + more); return (ms: number) => { more += ms; }; }

// ---- invites

test("invite.create makes a link that is shown once", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben");
  expect(await server.told(async () => {
    const made = await ben.call("invite.create", { days: 1, max_uses: 100 });
    expect(made.invite).toEqual({ id: 1, created_by: ben.id, created_at: NOW, expires_at: NOW + DAY, max_uses: 100, uses: 0 });
    expect(made.url).toMatch(new RegExp(`^${server.url}/invite#[A-Za-z0-9_-]{43}$`));
    expect(server.sql("SELECT kind, hash FROM invites")).toEqual([{ kind: "invite", hash: new Uint8Array(hash(tokenIn(made.url))) }]);
    const other = await ada.call("invite.create"); // a week and ten people when nobody says so
    expect(other.invite).toMatchObject({ expires_at: NOW + 7 * DAY, max_uses: 10 });
    expect(other.url).not.toBe(made.url);
    await ada.call("invite.create", { days: 30, max_uses: 1 });
  }, ada, ben)).toEqual([[], []]);
  for (const [field, value, message] of [["days", 0, "Choose 1 to 30 days."], ["days", 31, "Choose 1 to 30 days."], ["max_uses", 0, "Choose 1 to 100 people."], ["max_uses", 101, "Choose 1 to 100 people."]] as const)
    expect(await ada.fails("invite.create", { [field]: value })).toEqual(no(400, "invalid", message, field));
  for (const wrong of [{ days: -1 }, { days: 1.5 }, { max_uses: "10" }, { uses: 0 }]) expect(await ada.fails("invite.create", wrong)).toMatchObject({ code: "invalid", field: null });
  // Said before anything about the input.
  for (const one of [server.token(ben, ben), server.token(ada, ada), server.bot("bot", ada)]) for (const input of [{}, { days: 0 }]) expect(await one.fails("invite.create", input)).toEqual(BROWSER);
  expect(await server.nobody().fails("invite.create")).toEqual(OUT);
});

test("the address in a link is where people open moot", async () => {
  const start = async (who: Client, headers: Record<string, string> = {}) => ((await (await who.raw("invite.create", {}, headers)).json()) as { url: string }).url.split("#")[0]!;
  await using server = await TestServer.start();
  const ada = server.person("ada"), host = "chat.example.com:8484", origin = `http://${host}`;
  expect(await start(ada, { host, origin })).toBe("http://chat.example.com:8484/invite");
  expect(await start(ada, { host, origin, "x-forwarded-proto": "https", cookie: `__Host-${ada.headers.cookie}` })).toBe("https://chat.example.com:8484/invite");
  await using told = await TestServer.start({ url: "https://chat.example.com" });
  expect(await start(told.person("ada"))).toBe("https://chat.example.com/invite");
});

test("100 invites at most are open", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), most = no(409, "conflict", "There are already 100 open invites. Revoke one first.");
  for (let i = 0; i < 99; i++) await ben.call("invite.create", { days: 2 });
  const token = await invited(ada, { days: 1 });
  for (const one of [ada, ben]) expect(await one.fails("invite.create")).toEqual(most);
  // One that has ended makes room, whichever way it did.
  await ben.call("invite.revoke", { invite_id: 7 });
  await ben.call("invite.create", { days: 2 });
  expect(await ben.fails("invite.create")).toEqual(most);
  server.clock.advance(DAY);
  await ben.call("invite.create", { max_uses: 1 });
  expect(await ben.fails("invite.create")).toEqual(most);
  expect((await server.nobody().fails("invite.show", { token })).message).toBe("This invite has expired.");
});

test("invite.list shows those that still work: your own, an admin everyone's", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben", "admin"), cem = server.person("cem"), dan = server.person("dan"), made = [];
  for (const [who, days] of [[cem, 1], [ben, 3], [cem, 2], [cem, 3]] as const) made.push(await who.call("invite.create", { days, max_uses: 2 }));
  const [first, second, third, fourth] = made.map(({ invite }) => invite);
  expect(await cem.call("invite.list")).toEqual(list([fourth!, third!, first!], 100));
  for (const admin of [ada, ben]) expect(await admin.call("invite.list")).toEqual(list([fourth!, third!, second!, first!], 100));
  for (const one of [dan, server.bot("bot", ada)]) expect(await one.call("invite.list")).toEqual(list([], 100));
  expect(await server.nobody().fails("invite.list")).toEqual(OUT);

  await cem.call("invite.revoke", { invite_id: third!.id });
  server.clock.advance(DAY); // the first one ends
  const join = (token: string, handle: string) => server.nobody().signIn("invite.accept", { token, handle, name: handle, password: PASSWORD });
  await join(await invited(ben, { max_uses: 1 }), "eve");
  await join(tokenIn(made[3]!.url), "fay");
  expect((await ada.call("invite.list")).items).toEqual([{ ...fourth!, uses: 1 }, second!]);
  // A reset link is no invite.
  await ada.call("user.reset_link", { user: "dan" });
  expect((await ada.call("invite.list")).count).toBe(2);
});

test("invite.revoke cancels one, and one that has ended stays as it is", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), cem = server.person("cem"), missing = no(404, "not_found", "That invite doesn’t exist.");
  const [one, two] = [await invited(ben), await invited(ben)];
  await ada.call("user.reset_link", { user: "cem" });
  for (const [who, id] of [[cem, 1], [server.bot("bot", ada), 1], [ben, 99], [ben, -1], [ada, 3]] as const) expect(await who.fails("invite.revoke", { invite_id: id })).toEqual(missing);
  for (const wrong of [{}, { invite_id: "1" }, { invite_id: null }]) expect((await ada.fails("invite.revoke", wrong)).code).toBe("invalid");
  expect(await server.nobody().fails("invite.revoke", { invite_id: 1 })).toEqual(OUT);
  await server.nobody().call("invite.show", { token: one });

  expect(await server.told(async () => {
    expect(await server.token(ben, ben).call("invite.revoke", { invite_id: 1 })).toEqual({});
    await ada.call("invite.revoke", { invite_id: 2 });
  }, ada, ben)).toEqual([[], []]);
  for (const token of [one, two]) expect(await server.nobody().fails("invite.show", { token })).toEqual(no(410, "gone", "This invite was cancelled."));
  const old = await invited(ben, { days: 1 }), used = await invited(ben, { max_uses: 1 });
  await server.nobody().signIn("invite.accept", { token: used, handle: "dan", name: "Dan", password: PASSWORD });
  server.clock.advance(DAY);
  for (const id of [1, 2, 4, 5]) expect(await ben.call("invite.revoke", { invite_id: id })).toEqual({});
  expect(server.sql("SELECT revoked_at FROM invites WHERE kind = 'invite'").map((row) => row.revoked_at)).toEqual([NOW, NOW, null, null]);
  for (const [token, message] of [[old, "This invite has expired."], [used, "This invite was already used."]]) expect(await server.nobody().fails("invite.show", { token })).toEqual(no(410, "gone", message!));
  // Neither does it when its maker is deactivated.
  const open = await invited(ben);
  await ada.call("user.deactivate", { user: "ben" });
  for (const [token, message] of [[one, "This invite was cancelled."], [old, "This invite has expired."], [used, "This invite was already used."], [open, "This invite was cancelled."]])
    expect((await server.nobody().fails("invite.show", { token })).message).toBe(message!);
  await ada.call("user.reactivate", { user: "ben" });
  expect((await server.nobody().fails("invite.show", { token: open })).code).toBe("gone");
});

test("invite.show says what a link is for, until the last moment", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), nobody = server.nobody(), token = await invited(ada, { days: 1 }), reset = tokenIn((await ada.call("user.reset_link", { user: "ada" })).url);
  for (const one of [nobody, ada, server.bot("bot", ada)]) expect(await one.call("invite.show", { token })).toEqual({ workspace_name: "Harbour Bikes", invited_by: "Ada", expires_at: NOW + DAY });
  expect((await ada.call("invite.list")).items[0]!.uses).toBe(0);
  for (const wrong of ["", "nothing", token.slice(0, 42), `${token} `, reset]) expect(await nobody.fails("invite.show", { token: wrong })).toEqual(no(404, "not_found", "This invite link doesn’t work."));
  for (const wrong of [{}, { token: 1 }, { token, handle: "ben" }]) expect((await nobody.fails("invite.show", wrong)).code).toBe("invalid");
  server.clock.advance(DAY - 1);
  await nobody.call("invite.show", { token });
  server.clock.advance(1);
  expect(await nobody.fails("invite.show", { token })).toEqual(no(410, "gone", "This invite has expired."));
  // It is remembered for 30 days more.
  server.clock.advance(30 * DAY);
  server.app.cleanUp();
  expect((await nobody.fails("invite.show", { token })).code).toBe("gone");
  server.clock.advance(1);
  server.app.cleanUp();
  expect((await nobody.fails("invite.show", { token })).code).toBe("not_found");
});

const joining = (token: string, handle = " @Ben") => ({ token, handle, name: "  Ben \t Okafor ", password: PASSWORD });
test("invite.accept makes an account, in general only, and tells everyone", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), token = await invited(ada, { max_uses: 2 });
  await ada.call("channel.create", { name: "plans" });
  await ada.call("message.send", { channel: "general", text: "From before" });
  const { seq } = await ada.call("client.boot");
  const { out, cookie, browser: ben } = await server.nobody().signIn("invite.accept", joining(token), { "user-agent": "Firefox" });
  const user = profile(2, "ben", { name: "Ben Okafor" }), boot = await ben.call("client.boot");
  expect(cookie).toMatch(/^moot_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000$/);
  expect(out).toEqual({ user, notify: "mentions" });
  expect(boot.me).toEqual(out);
  expect(boot.channels.map(({ name }) => name)).toEqual(["general"]);
  // The past is not unread.
  const membership = { channel_id: 1, last_read_id: 1, notify: null, unread_count: 0, mention_count: 0, unread_thread_ids: [], counted_to: 1 }, { me, ...channel } = boot.channels[0]!;
  expect(me).toEqual(membership);
  expect(channel.member_count).toBe(2);
  const told = [{ type: "user.created", data: { user } }, { type: "member.joined", data: { channel, user_id: 2, by_id: 2 } }, { type: "read.updated", data: { membership } }];
  const heard = async (who: Client) => (await who.call("event.list", { since: seq })).items.map(({ type, data }) => ({ type, data }) as object);
  expect(await heard(ben)).toEqual(told);
  expect(await heard(ada)).toEqual(told.slice(0, 2));
  expect((await ben.call("auth.sessions")).items[0]!.user_agent).toBe("Firefox");
  expect(server.sql("SELECT password_hash FROM users WHERE id = 2")[0]!.password_hash).toStartWith("$argon2id$v=19$m=19456,t=2,p=1$");
  await server.nobody().signIn("auth.login", { handle: "ben", password: PASSWORD });
  // Whoever is signed in gets a second account, and this browser switches to it.
  const { browser: eve } = await ben.signIn("invite.accept", joining(token, "eve"));
  expect((await eve.call("client.boot")).me.user.handle).toBe("eve");
  expect(await server.nobody().fails("invite.accept", joining(token, "fay"))).toEqual(no(410, "gone", "This invite was already used."));
});

test("invite.accept looks at the input, then at the link, then at the handle, and hashes last", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), nobody = server.nobody(), token = await invited(ada, { max_uses: 1 }), hashing = spyOn(Bun.password, "hash");
  server.bot("bot", ada);
  for (const [field, value, message] of [
    ["name", "\u202e", "Enter a name."], ["name", "é".repeat(81), "Use at most 80 characters."], ["handle", "", "Enter a handle."], ["handle", "a".repeat(33), "Use at most 32 characters."],
    ["handle", "@all", "That handle is taken."], ["password", "x".repeat(9), "Use at least 10 characters."], ["password", "x".repeat(201), "Use at most 200 characters."],
  ]) expect(await nobody.fails("invite.accept", { ...joining("nothing"), [field!]: value })).toEqual(no(400, "invalid", message!, field));
  for (const input of [joining("nothing"), { ...joining("nothing", "a".repeat(32)), name: "é".repeat(80), password: "x".repeat(200) }]) expect(await nobody.fails("invite.accept", input)).toEqual(no(404, "not_found", "This invite link doesn’t work."));
  for (const taken of ["ada", "@Bot"]) expect(await nobody.fails("invite.accept", joining(token, taken))).toEqual(no(409, "conflict", "That handle is taken.", "handle"));
  expect(hashing).not.toHaveBeenCalled();
  expect((await ada.call("invite.list")).items[0]!.uses).toBe(0); // a taken handle costs no use
  // Two race for the last use, and two for a handle.
  const race = async (...inputs: object[]) => (await Promise.all(inputs.map((input) => nobody.raw("invite.accept", input)))).map((one) => one.status).sort();
  expect(await race(joining(token, "ben"), joining(token, "cem"))).toEqual([200, 410]);
  const more = await invited(ada, { max_uses: 5 });
  expect(await race(joining(more, "dan"), joining(more, "dan"))).toEqual([200, 409]);
  expect((await ada.call("invite.list")).items[0]!.uses).toBe(1);
  expect((await ada.call("user.list")).count).toBe(4);
});

// ---- client, event, workspace

test("client.boot is one's own channels, and everyone", async () => {
  await using server = await TestServer.start({ maxUpload: 1000 });
  const ada = server.person("ada"), ben = server.person("ben"), bot = server.bot("bot", ada);
  server.person("gus");
  await ada.call("user.deactivate", { user: "gus" });
  await ada.call("channel.create", { name: "secret", kind: "private" });
  await ada.call("channel.create", { name: "not-joined" });
  await ben.call("channel.create", { name: "plans", kind: "private" });
  await ben.call("channel.archive", { channel: "plans" });
  await ben.call("user.update", { notify: "all", status: "At sea" });
  await ben.call("dm.open", { users: ["ada"] });
  const boot = await ben.call("client.boot");
  expect(boot.me).toEqual({ user: profile(ben.id, "ben", { status: "At sea" }), notify: "all" } as any);
  expect(boot.users).toEqual((await ben.call("user.list")).items);
  expect(boot.users.map(({ handle, deactivated_at }) => [handle, deactivated_at])).toEqual([["ada", null], ["ben", null], ["bot", null], ["gus", NOW]]);
  expect(boot.channels.map(({ name, kind, archived_at, member_count, member_ids, me }) => [name, kind, archived_at, member_count, member_ids, me?.channel_id])).toEqual([
    ["general", "public", null, 2, null, 1], ["plans", "private", NOW, 1, null, 4], [null, "dm", null, 2, [ada.id, ben.id], 5],
  ]);
  expect(boot).toMatchObject({ version, max_message: 8000, max_upload: 1000, active_user_ids: [], workspace: { name: "Harbour Bikes", general_id: 1 } });
  expect(await ben.call("event.list")).toEqual({ items: [], count: 0, limit: 100, truncated: false, seq: boot.seq, reset: false });
  expect((await bot.call("client.boot")).channels).toEqual([]);
  expect(await server.nobody().fails("client.boot")).toEqual(OUT);
  expect((await ada.fails("client.boot", { since: 1 })).code).toBe("invalid");
});

test("event.list gives what the caller would hear, in pages", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), { seq: start } = await ben.call("event.list");
  await ada.call("channel.create", { name: "secret", kind: "private" });
  for (const status of ["1", "2", "3"]) await ada.call("user.update", { status });
  const { seq: end } = await ben.call("event.list"), statuses = (page: { items: any[] }) => page.items.map(({ data }) => data.user.status);
  const first = await ben.call("event.list", { since: start, limit: 2 });
  expect([statuses(first), first.count, first.limit, first.truncated, first.seq, first.reset]).toEqual([["1", "2"], 2, 2, true, end - 1, false]);
  const second = await ben.call("event.list", { since: first.seq, limit: 1 });
  expect([statuses(second), second.truncated, second.seq]).toEqual([["3"], false, end]); // a page that is just full is the last one too
  expect((await ada.call("event.list", { since: start })).items.map(({ type }) => type)).toEqual(["channel.created", "member.joined", "read.updated", "user.updated", "user.updated", "user.updated"]);
  // The place moves on, also when nothing was for them.
  await ada.call("message.send", { channel: "secret", text: "Quiet" });
  expect(await ben.call("event.list", { since: end })).toEqual({ items: [], count: 0, limit: 100, truncated: false, seq: end + 1, reset: false });
  // Too old, or from a server that a backup has overwritten.
  const reset = { items: [], count: 0, limit: 100, truncated: false, seq: end + 1, reset: true };
  for (const since of [-1, end + 2]) expect(await ben.call("event.list", { since })).toEqual(reset);
  expect((await ben.call("event.list", { since: 0 })).reset).toBe(false);
  server.clock.advance(30 * DAY + 1);
  server.app.cleanUp(); // the newest row stays
  expect(await ben.call("event.list", { since: end - 1 })).toEqual(reset);
  expect(await ben.call("event.list", { since: end })).toEqual({ ...reset, reset: false });
  for (const [limit, used] of [[1, 1], [500, 500], [501, 500], [4_294_967_295, 500]] as const) expect((await ben.call("event.list", { limit })).limit).toBe(used);
  expect(await ben.fails("event.list", { limit: 0 })).toMatchObject({ code: "invalid", field: "limit" });
  for (const wrong of [{ since: "1" }, { limit: -1 }, { types: [] }]) expect((await ben.fails("event.list", wrong)).code).toBe("invalid");
  expect(await server.nobody().fails("event.list")).toEqual(OUT);
});

test("workspace.update gives it another name, and tells everyone", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben", "admin"), cem = server.person("cem"), bot = server.bot("bot", ada);
  const { created_at } = (await ada.call("client.boot")).workspace, workspace = { name: "Harbour Boats", general_id: 1, created_at }, told = [{ type: "workspace.updated", data: { workspace } }];
  expect(await server.told(async () => {
    expect(await ben.call("workspace.update", { name: "  Harbour \t Bo\ufeffats\u200b " })).toEqual(workspace);
    expect(await ada.call("workspace.update", { name: "Harbour Boats " })).toEqual(workspace); // it has that name: nothing to tell
  }, ada, cem, bot)).toEqual([told, told, told] as any);
  expect((await cem.call("client.boot")).workspace).toEqual(workspace);
  expect((await server.nobody().call("server.info")).name).toBe("Harbour Boats");
  // A role comes before the input.
  for (const one of [cem, bot]) for (const name of ["Mine", ""]) expect(await one.fails("workspace.update", { name })).toEqual(ADMIN);
  for (const [name, message] of [["", "Enter a name."], [" \u202e\n", "Enter a name."], ["é".repeat(81), "Use at most 80 characters."]]) expect(await ada.fails("workspace.update", { name })).toEqual(no(400, "invalid", message!, "name"));
  for (const wrong of [{}, { name: null }, { name: 1 }, { name: "A", general_id: 2 }]) expect(await ada.fails("workspace.update", wrong)).toMatchObject({ code: "invalid", field: null });
  expect((await server.token(ada, ada).call("workspace.update", { name: "é".repeat(80) })).name).toBe("é".repeat(80));
});

// ---- user

test("user.list goes through everyone, in pages, and user.show finds one", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), bot = server.bot("bot", ada);
  server.person("gus");
  await ada.call("user.deactivate", { user: "gus" });
  const all = await ben.call("user.list");
  expect(all).toEqual(list([profile(1, "ada", { role: "owner" }), profile(2, "ben"), profile(3, "bot", { kind: "bot", name: "bot" }), profile(4, "gus", { deactivated_at: NOW })], 200) as any);
  expect(await bot.call("user.list")).toEqual(all);
  // While somebody new comes: nobody twice, and nobody left out.
  const first = await ben.call("user.list", { limit: 3 });
  expect([handles(first), first.count, first.truncated]).toEqual([["ada", "ben", "bot"], 3, true]);
  server.person("eve");
  const last = await ben.call("user.list", { limit: 2, cursor: first.next_cursor! });
  expect([handles(last), last.truncated, last.next_cursor]).toEqual([["gus", "eve"], false, null]);
  for (const [limit, used] of [[1000, 1000], [1001, 1000]] as const) expect((await ben.call("user.list", { limit })).limit).toBe(used);
  for (const [wrong, field] of [[{ limit: 0 }, "limit"], [{ cursor: "" }, "cursor"], [{ cursor: "ada" }, "cursor"], [{ cursor: "-1" }, "cursor"], [{ limit: "2" }, null], [{ role: "admin" }, null]] as const)
    expect(await ben.fails("user.list", wrong)).toMatchObject({ status: 400, code: "invalid", field });

  for (const user of [ben.id, String(ben.id), "ben", "@ben", " @Ben "]) expect(await bot.call("user.show", { user })).toEqual(all.items[1]!);
  expect((await ben.call("user.show", { user: "gus" })).deactivated_at).toBe(NOW);
  for (const user of [0, -1, 999, "999", "", "@", "be", "b%", "9".repeat(40)]) expect(await ben.fails("user.show", { user })).toEqual(NOBODY);
  for (const wrong of [{}, { user: null }, { user: 1.5 }, { user: ["ben"] }]) expect((await ben.fails("user.show", wrong)).code).toBe("invalid");
  for (const user of ["ada", "nobody"]) expect(await server.nobody().fails("user.show", { user })).toEqual(OUT);
});

test("user.update changes what others see, and only then tells them", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), user = profile(ben.id, "benny", { name: "Ben O.", status: "At the workshop" });
  expect(await server.told(async () => {
    expect(await ben.call("user.update", { name: " Ben  O. ", handle: "@Benny", status: "At the\nworkshop" })).toEqual({ user, notify: "mentions" } as any);
  }, ada, ben)).toEqual([[{ type: "user.updated", data: { user } }], [{ type: "user.updated", data: { user } }]]);
  expect((await ben.call("client.boot")).me.user).toEqual(user as any);
  expect(await ada.fails("user.show", { user: "ben" })).toEqual(NOBODY);
  // One's own level is for oneself.
  const level = [{ type: "notify.updated", data: { notify: "all", membership: null } }];
  expect(await server.told(() => ben.call("user.update", { notify: "all" }), ada, ben)).toEqual([[], level] as any);
  expect((await ben.call("client.boot")).me.notify).toBe("all");
  expect(await server.told(() => ben.call("user.update", { notify: "none", status: "" }), ada, ben)).toEqual([
    [{ type: "user.updated", data: { user: { ...user, status: "" } } }], [{ type: "user.updated", data: { user: { ...user, status: "" } } }, { type: "notify.updated", data: { notify: "none", membership: null } }],
  ] as any);
  // Nothing, or the same.
  expect(await server.told(async () => { for (const same of [{}, { handle: "BENNY", name: "Ben O.", notify: "none" as const, user: "benny" }, { user: ben.id, remove_avatar: true }]) await ben.call("user.update", same); }, ada, ben)).toEqual([[], []]);

  await ben.call("user.update", { name: "é".repeat(80), handle: "b".repeat(32), status: "é".repeat(80) });
  for (const [field, value, message] of [
    ["name", " ", "Enter a name."], ["name", "é".repeat(81), "Use at most 80 characters."], ["status", "é".repeat(81), "Use at most 80 characters."], ["handle", "", "Enter a handle."],
    ["handle", "b".repeat(33), "Use at most 32 characters."], ["handle", "here", "That handle is taken."],
  ]) expect(await ben.fails("user.update", { [field!]: value })).toEqual(no(400, "invalid", message!, field));
  expect(await ben.fails("user.update", { handle: "ada" })).toEqual(no(409, "conflict", "That handle is taken.", "handle"));
  for (const wrong of [{ notify: "loud" }, { role: "owner" }, { avatar: "1" }]) expect((await ben.fails("user.update", wrong)).code).toBe("invalid");
  // A deactivated person keeps theirs.
  server.person("gus");
  await ada.call("user.deactivate", { user: "gus" });
  expect((await ben.fails("user.update", { handle: "gus" })).code).toBe("conflict");
});

test("user.update of somebody else: an admin may change a bot", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), cem = server.person("cem", "admin"), bot = server.bot("bot", ada), user = profile(bot.id, "bot", { kind: "bot", name: "Deploys" });
  expect(await server.told(async () => expect(await cem.call("user.update", { user: "bot", name: "Deploys", notify: "none" })).toEqual({ user, notify: "none" } as any), ben, bot)).toEqual([
    [{ type: "user.updated", data: { user } }], [{ type: "user.updated", data: { user } }, { type: "notify.updated", data: { notify: "none", membership: null } }],
  ] as any);
  expect((await bot.call("user.update", { status: "Working" })).user.status).toBe("Working");
  expect(await ben.fails("user.update", { user: "bot", name: "Mine" })).toEqual(ADMIN);
  for (const one of [ada, cem, bot]) expect(await one.fails("user.update", { user: "ben", name: "Mine" })).toEqual(no(403, "forbidden", "Only they can do this."));
  expect(await ada.fails("user.update", { user: "nobody" })).toEqual(NOBODY);
  expect((await ada.call("user.show", { user: "ben" })).name).toBe("Ben");
});

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
test("a picture is one's own loose upload, and the old one goes away", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), bot = server.bot("bot", ada);
  const upload = async (who: Client, name: string, bytes: number[] | string | Uint8Array<ArrayBuffer>) => (await (await who.upload(name, typeof bytes === "string" ? bytes : Uint8Array.from(bytes))).json()) as { id: number; type: string };
  const files = () => server.sql<{ id: number }>("SELECT id FROM files").map(({ id }) => id), stored = () => readdirSync(server.app.files.dir, { recursive: true }).filter((name) => String(name).length > 60);
  const first = await upload(ben, "me at sea.png", [...PNG, 1]), user = profile(ben.id, "ben", { avatar_url: `/files/${first.id}/me%20at%20sea.png` });
  expect(await server.told(async () => expect(await ben.call("user.update", { avatar: first.id })).toEqual({ user, notify: "mentions" } as any), ada)).toEqual([[{ type: "user.updated", data: { user } }]]);
  // Every signed-in user may see it, and nobody else.
  for (const one of [ada, bot]) expect((await one.fetch(user.avatar_url!)).status).toBe(200);
  expect((await server.nobody().fetch(user.avatar_url!)).status).toBe(401);
  expect(await server.told(() => ben.call("user.update", { avatar: first.id }), ada)).toEqual([[]]); // it has that one
  // Another one: the old one's row and bytes go.
  const second = await upload(ben, "b.gif", "GIF89a, more or less");
  expect(stored()).toHaveLength(2);
  expect((await ben.call("user.update", { avatar: second.id })).user.avatar_url).toBe(`/files/${second.id}/b.gif`);
  expect([files(), stored().length]).toEqual([[second.id], 1]);
  expect((await ada.fetch(user.avatar_url!)).status).toBe(404);
  // It stays after a day, and what is only uploaded does not.
  const loose = await upload(ben, "c.png", [...PNG, 2]);
  server.clock.advance(DAY + 1);
  server.app.cleanUp();
  expect(files()).toEqual([second.id]);
  expect(await ben.fails("user.update", { avatar: loose.id })).toEqual(no(404, "not_found", "This file doesn’t exist.", "avatar"));
  expect(await server.told(async () => { for (let i = 0; i < 2; i++) expect((await ben.call("user.update", { remove_avatar: true })).user.avatar_url).toBeNull(); }, ada)).toMatchObject([[{ type: "user.updated" }]]);
  expect([files(), stored()]).toEqual([[], []]);

  const missing = no(404, "not_found", "This file doesn’t exist.", "avatar"), kind = no(400, "invalid", "Use a PNG, JPEG, GIF or WebP picture.", "avatar");
  const hers = await upload(ada, "a.png", PNG), sent = await upload(ben, "d.png", PNG), text = await upload(ben, "e.png", "not a picture"), avif = await upload(ben, "f.avif", "\0\0\0\x1cftypavif");
  await ben.call("message.send", { channel: "general", files: [sent.id] });
  for (const id of [hers.id, sent.id, 999]) expect(await ben.fails("user.update", { avatar: id })).toEqual(missing);
  for (const { id } of [text, avif]) expect(await ben.fails("user.update", { avatar: id })).toEqual(kind);
  const big = (size: number) => { const bytes = new Uint8Array(size); bytes.set([0xff, 0xd8, 0xff]); return bytes; };
  const most = await upload(ben, "g.jpg", big(2_000_000)), more = await upload(ben, "h.jpg", big(2_000_001)), webp = await upload(ben, "i.webp", "RIFF1234WEBP");
  expect(await ben.fails("user.update", { avatar: more.id })).toEqual(no(400, "invalid", "Use a picture of at most 2 MB.", "avatar"));
  for (const { id } of [webp, most]) await ben.call("user.update", { avatar: id });
  expect(await ben.fails("user.update", { avatar: hers.id, remove_avatar: true })).toMatchObject({ code: "invalid", field: "avatar" });
  // Nobody can take another's, or use one twice. An admin gives a bot one of their own.
  const { id: used } = hers;
  expect((await ada.call("user.update", { user: "bot", avatar: used })).user.avatar_url).toBe(`/files/${used}/a.png`);
  expect(await ada.fails("user.update", { avatar: used })).toEqual(missing);
  // The same bytes as somebody else's: only the row goes.
  await ada.call("user.update", { user: "bot", remove_avatar: true });
  const again = server.sql<{ sha256: string }>("SELECT sha256 FROM files WHERE id = ?", sent.id)[0]!;
  expect(existsSync(server.app.files.pathOf(again.sha256))).toBe(true);
});

test("user.set_role changes what somebody may do, at once", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), cem = server.person("cem", "admin"), bot = server.bot("bot", ada), user = profile(ben.id, "ben", { role: "admin" });
  expect(await server.told(async () => expect(await cem.call("user.set_role", { user: "ben", role: "admin" })).toEqual(user as any), ada, bot)).toEqual([[{ type: "user.updated", data: { user } }], [{ type: "user.updated", data: { user } }]]);
  await ben.call("workspace.update", { name: "Ben was here" });
  expect(await server.told(() => cem.call("user.set_role", { user: "ben", role: "admin" }), ada)).toEqual([[]]); // the same: nothing to tell

  expect(await cem.fails("user.set_role", { user: "ben", role: "owner" })).toEqual(OWNER);
  for (const role of ["member", "admin", "owner"]) expect(await cem.fails("user.set_role", { user: "ada", role })).toEqual(OWNER);
  expect(await ada.fails("user.set_role", { user: "bot", role: "admin" })).toEqual(no(400, "invalid", "A bot has no role.", "user"));
  expect(await ada.fails("user.set_role", { user: "nobody", role: "admin" })).toEqual(NOBODY);
  for (const wrong of [{ user: "ben" }, { user: "ben", role: "boss" }, { user: "ben", role: null }]) expect((await ada.fails("user.set_role", wrong)).code).toBe("invalid");
  expect(await server.token(ada, ada).fails("user.set_role", { user: "ben", role: "member" })).toEqual(BROWSER);
  // The last owner stays one.
  const last = no(409, "conflict", "Make someone else an owner first.");
  for (const role of ["admin", "member"]) expect(await ada.fails("user.set_role", { user: "ada", role })).toEqual(last);
  expect((await ada.call("user.set_role", { user: "ada", role: "owner" })).role).toBe("owner");
  await ada.call("user.set_role", { user: "ben", role: "owner" });
  expect((await ben.call("user.set_role", { user: "ada", role: "member" })).role).toBe("member");
  for (const input of [{ user: "ben", role: "member" }, { user: "nobody" }]) expect(await ada.fails("user.set_role", input)).toEqual(ADMIN);
  // One who is deactivated does not count.
  await ben.call("user.set_role", { user: "cem", role: "owner" });
  await ben.call("user.deactivate", { user: "cem" });
  expect(await ben.fails("user.set_role", { user: "ben", role: "admin" })).toEqual(last);
  expect(await ben.fails("user.set_role", { user: "cem", role: "member" })).toEqual(no(409, "conflict", "Cem is deactivated.", "user"));
});

test("who is a member again keeps nothing of an admin", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben", "admin");
  server.person("cem");
  const { id: robot } = await ben.call("user.create_bot", { handle: "robot", name: "Robot" });
  const mine = server.token(ben, ben), bot = server.token(robot, ben), other = server.token(robot, ada);
  const reset = tokenIn((await ben.call("user.reset_link", { user: "cem" })).url), kept = tokenIn((await ada.call("user.reset_link", { user: "ben" })).url), invite = await invited(ben);
  const ears = await listening(ben, mine, bot, other);
  // From owner to admin changes nothing of it.
  await ada.call("user.set_role", { user: "ben", role: "owner" });
  await ada.call("user.set_role", { user: "ben", role: "admin" });
  for (const one of [mine, bot, other]) await one.call("client.boot");
  await ben.call("user.set_role", { user: "ben", role: "member" }); // they may do it themselves
  expect(await ears[2]!.closed.promise).toEqual(SIGNED_OUT);
  expect(await bot.fails("client.boot")).toEqual(OUT);
  for (const one of [ben, mine, other]) await one.call("client.boot");
  expect([0, 1, 3].map((i) => ears[i]!.socket.readyState)).toEqual([1, 1, 1]);
  expect((await ada.call("token.list", { user: "robot" })).items.map(({ created_by }) => created_by)).toEqual([ada.id]);
  expect(await server.nobody().fails("auth.reset_password", { token: reset, password: "a new one, really" })).toEqual(no(410, "gone", "This link has ended."));
  await server.nobody().call("invite.show", { token: invite }); // anyone may invite
  await server.nobody().call("auth.reset_password", { token: kept, password: "a new one, really" });
  // The tokens do not come back with the role.
  await ada.call("user.set_role", { user: "ben", role: "admin" });
  expect(await bot.fails("client.boot")).toEqual(OUT);
});

test("user.deactivate ends all that opens a door, and leaves what was said", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben", "admin"), cem = server.person("cem");
  const { id: robot } = await ben.call("user.create_bot", { handle: "robot", name: "Robot" }), mine = server.token(ben, ben), bot = server.token(robot, ben), other = server.token(robot, ada);
  const { browser: phone } = await server.nobody().signIn("auth.login", { handle: "ben", password: PASSWORD });
  const forBen = tokenIn((await ada.call("user.reset_link", { user: "ben" })).url), byBen = tokenIn((await ben.call("user.reset_link", { user: "cem" })).url), invite = await invited(ben);
  await phone.call("push.subscribe", { endpoint: "https://fcm.googleapis.com/ben", ...KEYS });
  const { id: channel } = await ben.call("channel.create", { name: "plans" }), said = await ben.call("message.send", { channel: "plans", text: "Mine" });
  await cem.call("channel.join", { channel: "plans" });
  const ears = await listening(ben, phone, mine, bot, other, cem), user = profile(ben.id, "ben", { role: "admin", deactivated_at: NOW });
  await ben.call("presence.set", { state: "active" });
  await ears[5]!.until(({ type, data }) => type === "presence" && data.active_user_ids.includes(ben.id));

  expect(await cem.fails("user.deactivate", { user: "ben" })).toEqual(ADMIN);
  expect(await other.fails("user.deactivate", { user: "ben" })).toEqual(ADMIN);
  expect(await ben.fails("user.deactivate", { user: "ada" })).toEqual(OWNER);
  for (const one of [ada, ben]) expect(await one.fails("user.deactivate", { user: one.id })).toEqual(no(409, "conflict", "You can’t deactivate yourself.", "user"));
  expect(await ada.fails("user.deactivate", { user: 99 })).toEqual(NOBODY);

  expect(await server.told(async () => expect(await server.token(ada, ada).call("user.deactivate", { user: "@ben" })).toEqual(user as any), ada, cem, other)).toEqual(Array(3).fill([{ type: "user.deactivated", data: { user } }]) as any);
  for (const i of [0, 1, 2]) expect(await ears[i]!.closed.promise).toEqual({ code: 4401, reason: "deactivated" });
  expect(await ears[3]!.closed.promise).toEqual(SIGNED_OUT); // a token of a bot, which is still there
  for (const one of [ben, phone, mine, bot]) expect(await one.fails("client.boot")).toEqual(OUT);
  await other.call("client.boot");
  expect(server.sql("SELECT (SELECT count(*) FROM sessions WHERE user_id = ?1) + (SELECT count(*) FROM tokens WHERE user_id = ?1 OR created_by = ?1) + (SELECT count(*) FROM push_subscriptions) AS n", ben.id)).toEqual([{ n: 0 }]);
  for (const token of [forBen, byBen]) expect((await server.nobody().fails("auth.reset_password", { token, password: "a new one, really" })).message).toBe("This link has ended.");
  expect((await server.nobody().fails("invite.show", { token: invite })).message).toBe("This invite was cancelled.");
  expect((await cem.call("client.boot")).active_user_ids).toEqual([]);
  // What stays: the messages, the memberships, the handle. They are not counted.
  expect((await cem.call("message.list", { channel })).items).toEqual([said]);
  expect(server.sql("SELECT user_id FROM members WHERE channel_id = ?", channel)).toHaveLength(2);
  expect((await cem.call("channel.show", { channel })).member_count).toBe(1);

  expect(await server.told(async () => { expect(await ada.call("user.deactivate", { user: "ben" })).toEqual(user as any); }, cem)).toEqual([[]]); // again
  // Back in: the old password works, tokens and links do not come back.
  const back = { ...user, deactivated_at: null };
  for (const one of [cem, other]) expect(await one.fails("user.reactivate", { user: "ben" })).toEqual(ADMIN);
  expect(await ada.fails("user.reactivate", { user: "nobody" })).toEqual(NOBODY);
  expect(await server.told(async () => { for (let i = 0; i < 2; i++) expect(await ada.call("user.reactivate", { user: "ben" })).toEqual(back as any); }, cem)).toEqual([[{ type: "user.updated", data: { user: back } }]]);
  for (const one of [ben, phone, mine, bot]) expect(await one.fails("client.boot")).toEqual(OUT);
  const { browser } = await server.nobody().signIn("auth.login", { handle: "ben", password: PASSWORD });
  expect((await browser.call("client.boot")).channels.map(({ name }) => name)).toEqual(["general", "plans"]);
});

test("an owner can be deactivated by an owner only, and a bot by an admin", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben", "owner"), cem = server.person("cem", "admin"), bot = server.bot("bot", ada), [ears] = await listening(bot);
  await cem.call("user.deactivate", { user: "bot" });
  expect(await ears!.closed.promise).toEqual({ code: 4401, reason: "deactivated" });
  await ada.call("user.deactivate", { user: "ben" });
  expect(await cem.fails("user.reactivate", { user: "ben" })).toEqual(OWNER);
  await ada.call("user.reactivate", { user: "ben" });
  expect(await ben.fails("client.boot")).toEqual(OUT);
});

test("user.reset_link is for a person, below or beside you", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), cem = server.person("cem", "admin"), bot = server.bot("bot", ada);
  expect(await server.told(async () => {
    const made = await cem.call("user.reset_link", { user: "ben" });
    expect(made).toEqual({ url: expect.stringMatching(new RegExp(`^${server.url}/reset#[A-Za-z0-9_-]{43}$`)), expires_at: NOW + DAY });
    expect(server.sql("SELECT kind, hash, user_id, created_by, max_uses FROM invites")).toEqual([{ kind: "reset", hash: new Uint8Array(hash(tokenIn(made.url))), user_id: ben.id, created_by: cem.id, max_uses: 1 }]);
  }, ada, ben)).toEqual([[], []]);
  await ben.call("client.boot");
  expect(await cem.fails("user.reset_link", { user: "ada" })).toEqual(OWNER);
  for (const one of [ben, bot]) expect(await one.fails("user.reset_link", { user: "cem" })).toEqual(ADMIN);
  expect(await server.token(ada, ada).fails("user.reset_link", { user: "ben" })).toEqual(BROWSER);
  expect(await ada.fails("user.reset_link", { user: "bot" })).toEqual(no(400, "invalid", "A bot has no password.", "user"));
  expect(await ada.fails("user.reset_link", { user: "nobody" })).toEqual(NOBODY);
  await ada.call("user.deactivate", { user: "ben" });
  expect(await ada.fails("user.reset_link", { user: "ben" })).toEqual(no(409, "conflict", "Ben is deactivated.", "user"));
});

test("user.create_bot makes one that is in no channel", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben", "admin"), cem = server.person("cem"), user = profile(4, "deploy-bot", { kind: "bot", name: "Deploy bot" });
  expect(await server.told(async () => expect(await ben.call("user.create_bot", { handle: "@Deploy-Bot", name: " Deploy  bot " })).toEqual(user as any), ada, cem)).toEqual([[{ type: "user.created", data: { user } }], [{ type: "user.created", data: { user } }]]);
  const bot = server.token(4, ben);
  expect((await bot.call("client.boot")).channels).toEqual([]);
  await bot.call("channel.join", { channel: "general" });
  for (const taken of ["ada", "Deploy-Bot"]) expect(await ada.fails("user.create_bot", { handle: taken, name: "x" })).toEqual(no(409, "conflict", "That handle is taken.", "handle"));
  for (const [input, field] of [[{ handle: "9", name: "x" }, "handle"], [{ handle: "everyone", name: "x" }, "handle"], [{ handle: "x", name: "" }, "name"], [{ handle: "x", name: "é".repeat(81) }, "name"], [{ handle: "x" }, null]] as const)
    expect(await ada.fails("user.create_bot", input)).toMatchObject({ status: 400, code: "invalid", field });
  for (const one of [cem, bot]) expect(await one.fails("user.create_bot", { handle: "mine", name: "Mine" })).toEqual(ADMIN);
  expect(await server.nobody().fails("auth.login", { handle: "deploy-bot", password: "" })).toMatchObject({ code: "unauthorized" });
});

// ---- token

test("token.create, token.list and token.revoke, for oneself and for a bot", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), cem = server.person("cem", "admin"), { id: robot } = await ada.call("user.create_bot", { handle: "robot", name: "Robot" });
  const row = { id: 1, user_id: ben.id, name: "My laptop", created_by: ben.id, created_at: NOW, last_used_at: null as number | null };
  let secret = "", bots = "";
  expect(await server.told(async () => {
    const made = await ben.call("token.create", { name: " My  laptop" });
    expect(made).toEqual({ token: row, secret: expect.stringMatching(/^moot_[A-Za-z0-9_-]{43}$/) });
    secret = made.secret;
    expect(server.sql("SELECT hash FROM tokens")).toEqual([{ hash: new Uint8Array(hash(secret)) }]);
    const forBot = await cem.call("token.create", { name: "Deploys", user: "@robot" });
    expect(forBot.token).toEqual({ id: 2, user_id: robot, name: "Deploys", created_by: cem.id, created_at: NOW, last_used_at: null });
    bots = forBot.secret;
  }, ada, ben)).toEqual([[], []]);
  const as = (one: string) => Object.assign(server.nobody(), { headers: { authorization: `Bearer ${one}` } });
  expect((await as(secret).call("client.boot")).me.user.handle).toBe("ben");
  expect((await as(bots).call("client.boot")).me.user.handle).toBe("robot");
  row.last_used_at = NOW;
  for (const one of [ben, as(secret)]) expect(await one.call("token.list")).toEqual(list([row], 50));
  expect(await ben.call("token.list", { user: "ben" })).toEqual(list([row], 50));
  for (const one of [ada, cem]) expect((await one.call("token.list", { user: "robot" })).items.map(({ name }) => name)).toEqual(["Deploys"]);
  expect((await as(bots).call("token.list")).count).toBe(1);
  expect(await ada.call("token.list")).toEqual(list([], 50));

  // Whose they are.
  const theirs = no(403, "forbidden", "Only they can do this."), missing = no(404, "not_found", "That token doesn’t exist.");
  for (const op of ["token.create", "token.list"] as const) {
    expect(await ada.fails(op, { ...(op === "token.create" ? { name: "x" } : {}), user: "ben" })).toEqual(theirs);
    expect(await ben.fails(op, { ...(op === "token.create" ? { name: "x" } : {}), user: "robot" })).toEqual(ADMIN);
  }
  for (const one of [as(secret), as(bots)]) expect(await one.fails("token.create", { name: "x" })).toEqual(BROWSER);
  for (const [who, id] of [[ada, 1], [ben, 2], [as(bots), 1], [ben, 99]] as const) expect(await who.fails("token.revoke", { token_id: id })).toEqual(missing);
  for (const name of ["", "é".repeat(81)]) expect(await ben.fails("token.create", { name })).toMatchObject({ code: "invalid", field: "name" });
  for (const wrong of [{}, { token_id: "1" }]) expect((await ben.fails("token.revoke", wrong)).code).toBe("invalid");
  expect(await server.nobody().fails("token.list")).toEqual(OUT);

  const ears = await listening(ben, as(secret), as(bots));
  expect(await ada.call("token.revoke", { token_id: 2 })).toEqual({});
  expect(await ears[2]!.closed.promise).toEqual(SIGNED_OUT);
  expect(await as(secret).call("token.revoke", { token_id: 1 })).toEqual({}); // it may end itself
  expect(await ears[1]!.closed.promise).toEqual(SIGNED_OUT);
  expect(ears[0]!.socket.readyState).toBe(WebSocket.OPEN);
  for (const one of [as(secret), as(bots)]) expect(await one.fails("client.boot")).toEqual(OUT);
  expect(await ben.fails("token.revoke", { token_id: 1 })).toEqual(missing);
});

test("50 tokens at most, and none for a bot that is gone or belongs to a webhook", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada");
  await ada.call("user.create_bot", { handle: "robot", name: "Robot" });
  for (let i = 0; i < 50; i++) await ada.call("token.create", { name: "é".repeat(80), user: "robot" });
  expect(await ada.fails("token.create", { name: "x", user: "robot" })).toEqual(no(409, "conflict", "There are already 50 tokens. Revoke one first."));
  expect((await ada.call("token.list", { user: "robot" })).count).toBe(50);
  await ada.call("token.create", { name: "x" });
  await ada.call("token.revoke", { token_id: 1 });
  await ada.call("token.create", { name: "x", user: "robot" });
  await ada.call("user.deactivate", { user: "robot" });
  expect(await ada.fails("token.create", { name: "x", user: "robot" })).toEqual(no(409, "conflict", "Robot is deactivated.", "user"));
  expect((await ada.call("token.list", { user: "robot" })).count).toBe(0);
  const { webhook } = await ada.call("webhook.create", { kind: "incoming", name: "Deploys", channel: "general" });
  expect(await ada.fails("token.create", { name: "x", user: webhook.user_id! })).toEqual(no(400, "invalid", "A webhook’s bot has no tokens.", "user"));
});

test("a setup link lets nobody look at an invite", async () => {
  await using server = await TestServer.start();
  const token = tokenIn(newSetupLink(server.app.store, server.url)!);
  for (const [op, input] of [["invite.show", { token }], ["invite.accept", joining(token)], ["auth.reset_password", { token, password: PASSWORD }]] as const) expect((await server.nobody().fails(op, input)).code).toBe("not_found");
});

// ---- presence

test("presence.set tells everyone who is there, when it changes", async () => {
  await using server = await TestServer.start();
  const advance = later(), ada = server.person("ada"), ben = server.person("ben"), bot = server.bot("bot", ada);
  const ids = (one: { frames: any[] }) => one.frames.filter(({ type }) => type === "presence").map(({ data }) => data.active_user_ids);
  expect(await ben.call("presence.set", { state: "active" })).toEqual({});
  expect((await ada.call("client.boot")).active_user_ids).toEqual([]); // not without a stream
  const [hers] = await listening(ada);
  expect(ids(hers!)).toEqual([[]]);
  const [his] = await listening(ben);
  expect(ids(his!)).toEqual([[ben.id]]);
  expect(his!.frames.map(({ type }) => type)).toEqual(["presence", "ping"]);
  await hers!.until(() => ids(hers!).length === 2);
  await ben.call("presence.set", { state: "active" }); // again: nobody is told
  await ada.call("presence.set", { state: "active" });
  await hers!.until(() => ids(hers!).length === 3);
  await server.token(ben, ben).call("presence.set", { state: "away" });
  await ben.call("presence.set", { state: "away" });
  await hers!.until(() => ids(hers!).length === 4);
  expect(ids(hers!)).toEqual([[], [ben.id], [ada.id, ben.id], [ada.id]]);

  // The last stream closes: they are there for 10 seconds more, so a reload does not show.
  await ben.call("presence.set", { state: "active" });
  his!.close();
  await his!.closed.promise;
  const active = async () => (await ada.call("client.boot")).active_user_ids;
  await listening(ada); // the server has heard of the close by now
  expect(await active()).toEqual([ada.id, ben.id]);
  advance(10_000);
  expect(await active()).toEqual([ada.id]);
  // 10 minutes after the last time that they said so.
  await listening(ben);
  await ben.call("presence.set", { state: "active" });
  advance(5 * 60_000);
  await ada.call("presence.set", { state: "active" });
  expect(await active()).toEqual([ada.id, ben.id]);
  advance(5 * 60_000);
  expect(await active()).toEqual([ada.id]);

  expect(await bot.fails("presence.set", { state: "active" })).toEqual(no(403, "forbidden", "A bot cannot do this."));
  for (const wrong of [{}, { state: "asleep" }]) expect((await ada.fails("presence.set", wrong)).code).toBe("invalid");
  expect(await server.nobody().fails("presence.set", { state: "active" })).toEqual(OUT);
  expect(server.sql("SELECT type FROM events WHERE type = 'presence'")).toEqual([]);
});
