/** Signing in and out, setting up, the cookie, and how long each secret works: contract.md, sections 1, 4 and 6. */
import { afterEach, expect, jest, spyOn, test } from "bun:test";
import type { Op } from "../src/api/ops";
import { hash } from "../src/server/auth";
import { newResetLink, newSetupLink } from "../src/server/links";
import { version } from "../src/version";
import { KEYS } from "./samples";
import { Client, type Failed, type Listener, NOW, PASSWORD, TestServer } from "./server";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const HASH = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{43}\$[A-Za-z0-9+/]{43}$/;
const WRONG = { status: 401, code: "unauthorized", message: "That handle and password don’t match.", field: null, retry_after: null } as const;
const OUT = { status: 401, code: "unauthorized", message: "Sign in to go on.", field: null, retry_after: null } as const;
const no = (status: number, code: Failed["code"], message: string, field: string | null = null) => ({ status, code, message, field, retry_after: null });
const tokenIn = (link: string) => link.split("#")[1]!;
const right = { handle: "ada", password: PASSWORD };
afterEach(() => { jest.restoreAllMocks(); });

/** Holds every hash and check of a password until it is let go. `asked` is how many wait or are done. */
function hold(which: "hash" | "verify") {
  const real = Bun.password[which] as (...args: any[]) => Promise<any>, gate = Promise.withResolvers<void>(), started: any[][] = [];
  let news = Promise.withResolvers<void>();
  spyOn(Bun.password, which).mockImplementation((async (...args: any[]) => {
    started.push(args);
    news.resolve();
    news = Promise.withResolvers();
    await gate.promise;
    return real.apply(Bun.password, args);
  }) as any);
  return { started, go: gate.resolve, async until(n: number) { while (started.length < n) await news.promise; } };
}

// ---- server, setup

const empty = async () => { const server = await TestServer.start(), link = () => tokenIn(newSetupLink(server.app.store, server.url)!); return { server, link }; };
const setup = (token: string) => ({ token, workspace_name: " Harbour  Bikes ", handle: "@Mia", name: "Mia Larsen", password: "harbour1234" });

test("server.info says what a page needs before anyone signs in", async () => {
  const { server, link } = await empty();
  await using _ = server;
  expect(await server.nobody().call("server.info")).toEqual({ name: null, version, needs_setup: true, min_password: 10 });
  link();
  const { browser } = await server.nobody().signIn("setup.complete", setup(link()));
  for (const client of [server.nobody(), browser, server.bot("bot", browser)]) expect(await client.call("server.info")).toEqual({ name: "Harbour Bikes", version, needs_setup: false, min_password: 10 });
  expect((await browser.fails("server.info", { x: 1 })).code).toBe("invalid");
});

test("setup.complete names the workspace and makes its owner", async () => {
  const { server, link } = await empty(), nobody = server.nobody();
  await using _ = server;
  const old = link(), token = link();
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(await nobody.fails("setup.complete", setup(old))).toEqual(no(404, "not_found", "This setup link doesn’t work."));

  const { out, browser } = await nobody.signIn("setup.complete", setup(token), { "user-agent": "x".repeat(301) });
  const user = { id: 1, kind: "human", handle: "mia", name: "Mia Larsen", role: "owner", status: "", avatar_url: null, created_at: NOW, deactivated_at: null };
  expect(out).toEqual({ user, notify: "mentions" });
  const boot = await browser.call("client.boot"), { created_at } = boot.workspace;
  const membership = { channel_id: 1, last_read_id: 0, notify: null, unread_count: 0, mention_count: 0, unread_thread_ids: [], counted_to: 0 };
  const general = { id: 1, kind: "public", name: "general", topic: "", created_by: 1, created_at: NOW, archived_at: null, member_count: 1, member_ids: null, last_message_id: null, last_message_at: null };
  expect(boot).toEqual({
    me: out, workspace: { name: "Harbour Bikes", general_id: 1, created_at }, users: [user], channels: [{ ...general, me: membership }], active_user_ids: [], seq: 5,
    version, max_message: 8000, max_upload: 50_000_000,
  } as any);
  expect((await browser.call("event.list", { since: 0 })).items).toEqual([
    { type: "workspace.updated", data: { workspace: boot.workspace } },
    { type: "user.created", data: { user } },
    { type: "channel.created", data: { channel: { ...general, member_count: 0 } } },
    { type: "member.joined", data: { channel: general, user_id: 1, by_id: 1 } },
    { type: "read.updated", data: { membership } },
  ].map((event, i) => ({ seq: i + 1, at: NOW, ...event })) as any);
  expect(server.sql("SELECT channel_id, user_id FROM events").map(Object.values)).toEqual([[null, null], [null, null], [null, null], [1, 1], [null, 1]]);

  // Nothing in clear text, and no link is left. Said before anything about the link.
  const [kept] = server.sql("SELECT password_hash, hash, length(user_agent) AS agent, (SELECT count(*) FROM invites) AS links FROM users u, sessions s");
  expect(kept).toEqual({ password_hash: expect.stringMatching(HASH), hash: expect.any(Uint8Array), agent: 300, links: 0 });
  expect(Buffer.from(kept!.hash)).toEqual(Buffer.from(hash(browser.headers.cookie!.split("=")[1]!)));
  for (const token of [old, "nothing"]) expect(await nobody.fails("setup.complete", setup(token))).toEqual(no(409, "conflict", "moot is already set up."));
  expect(newSetupLink(server.app.store, server.url)).toBeUndefined();
});

test("setup.complete takes each field up to its limit, and not one past it", async () => {
  const { server, link } = await empty(), nobody = server.nobody();
  await using _ = server;
  link();
  const hashing = hold("hash");
  // With a wrong token: what gets as far as that is good input. And it costs no hash.
  for (const [field, value] of [
    ["workspace_name", "é".repeat(80)], ["name", "é".repeat(80)], ["name", "🎉".repeat(80)], ["handle", "a"], ["handle", "a".repeat(32)], ["handle", "a.b_c-d9"], ["password", "é".repeat(10)], ["password", " ".repeat(200)],
  ]) expect((await nobody.fails("setup.complete", { ...setup("nothing"), [field!]: value })).status).toBe(404);
  for (const [field, value, message] of [
    ["workspace_name", "\u200b ", "Enter a name."], ["workspace_name", "é".repeat(81), "Use at most 80 characters."],
    ["name", "", "Enter a name."], ["name", "é".repeat(81), "Use at most 80 characters."],
    ["handle", "@", "Enter a handle."], ["handle", "a".repeat(33), "Use at most 32 characters."],
    ...["mia larsen", "mía", "@@mia", "mia\0"].map((bad) => ["handle", bad, "Use letters, numbers, dots, dashes and underscores."]),
    ...["1mia", "-mia", "mia.", "mia-", "_"].map((bad) => ["handle", bad, "Start with a letter, and end with a letter or a number."]),
    ...["Channel", "@here", "everyone", "all"].map((bad) => ["handle", bad, "That handle is taken."]),
    ["password", "é".repeat(9), "Use at least 10 characters."], ["password", "é".repeat(201), "Use at most 200 characters."],
  ]) expect(await nobody.fails("setup.complete", { ...setup("nothing"), [field!]: value })).toEqual(no(400, "invalid", message!, field));
  for (const wrong of [{ name: null }, { role: "owner" }, { password: 1_234_567_890 }]) expect(await nobody.fails("setup.complete", { ...setup("nothing"), ...wrong })).toMatchObject({ code: "invalid", field: null });
  expect(hashing.started).toEqual([]);
  expect((await nobody.call("server.info")).needs_setup).toBe(true);
});

test("two setups at once make one owner", async () => {
  const { server, link } = await empty(), token = link(), hashing = hold("hash");
  await using _ = server;
  const both = ["mia", "tom"].map((handle) => server.nobody().raw("setup.complete", { ...setup(token), handle }));
  await hashing.until(2); // both links were good so far
  hashing.go();
  const answers = await Promise.all(both);
  expect(answers.map((one) => one.status).sort()).toEqual([200, 409]);
  expect(server.sql("SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM channels) AS channels, count(*) AS sessions FROM sessions")).toEqual([{ users: 1, channels: 1, sessions: 1 }]);
});

// ---- auth.login

test("auth.login gives a session, and the one there was stays", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada");
  const { out, cookie, browser } = await server.nobody().signIn("auth.login", { ...right, handle: " @Ada" });
  expect(out).toEqual((await browser.call("client.boot")).me);
  expect(cookie).toMatch(/^moot_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000$/);
  const { browser: third } = await browser.signIn("auth.login", right);
  expect(third.headers.cookie).not.toBe(browser.headers.cookie);
  expect(await server.told(async () => { for (const one of [ada, browser, third]) await one.call("client.boot"); await browser.signIn("auth.login", right); }, ada)).toEqual([[]]);
  expect(server.sql("SELECT user_id FROM sessions")).toHaveLength(4);
});

test("auth.login says the same for whatever does not fit", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), gus = server.person("gus"), nobody = server.nobody();
  server.bot("bot", ada);
  await ada.call("user.deactivate", { user: "gus" });
  const checks = spyOn(Bun.password, "verify");
  for (const [handle, password] of [
    ["ada", "ten or morE"], ["ada", " ten or more"], ["ada", ""], ["ada", "x".repeat(200)], ["ben", PASSWORD], ["no handle", PASSWORD], ["", ""], ["bot", PASSWORD], [String(ada.id), PASSWORD],
    ["gus", "ten or morE"], // not that they are deactivated: only the right password tells that
  ]) expect(await nobody.fails("auth.login", { handle, password })).toEqual(WRONG);
  // A handle that nobody has costs a check too, on a hash that takes as long as a real one.
  expect(checks).toHaveBeenCalledTimes(10);
  for (const i of [4, 5, 6, 7, 8]) expect(checks.mock.calls[i]![1]).toStartWith("$argon2id$v=19$m=19456,t=2,p=1$");
  expect(await nobody.fails("auth.login", { handle: "gus", password: PASSWORD })).toEqual(no(403, "forbidden", "This account is deactivated. Ask an admin."));
  expect(await nobody.fails("auth.login", { handle: "ada", password: "x".repeat(201) })).toEqual(no(400, "invalid", "Use at most 200 characters.", "password"));
  for (const wrong of [{}, { handle: "ada" }, { ...right, remember: true }, { ...right, password: 1 }]) expect((await nobody.fails("auth.login", wrong)).code).toBe("invalid");
  expect(server.sql("SELECT user_id FROM sessions")).toEqual([{ user_id: ada.id }]);
  expect(gus.id).toBe(2);
});

test("what changes while the password is checked counts", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), [{ password_hash } = { password_hash: "" }] = server.sql<{ password_hash: string }>("SELECT password_hash FROM users");
  for (const change of ["password_hash = 'another'", "deactivated_at = 1"]) {
    const checking = hold("verify"), answer = server.nobody().fails("auth.login", right);
    await checking.until(1);
    server.app.store.write((tx) => tx.run(`UPDATE users SET ${change}`));
    checking.go();
    expect(await answer).toEqual(WRONG);
    jest.restoreAllMocks();
    server.app.store.write((tx) => tx.run("UPDATE users SET deactivated_at = NULL, password_hash = ?", password_hash));
  }
  expect(server.sql("SELECT user_id FROM sessions")).toEqual([{ user_id: ada.id }]);
});

test("at most 4 passwords are hashed at a time", async () => {
  await using server = await TestServer.start();
  server.person("ada");
  const checking = hold("verify"), all = Array.from({ length: 7 }, () => server.nobody().raw("auth.login", right));
  await checking.until(4);
  await server.nobody().call("server.info"); // the other three have come in, and the server goes on meanwhile
  expect(checking.started).toHaveLength(4);
  checking.go();
  expect((await Promise.all(all)).map((one) => one.status)).toEqual(Array(7).fill(200));
  expect(checking.started).toHaveLength(7);
});

test("the 51st session ends the one used longest ago, and its stream", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben");
  server.clock.advance(1000);
  const { browser: old } = await server.nobody().signIn("auth.login", right);
  // Her first one is used again, more than an hour later: so the second one is the one to go.
  server.clock.advance(HOUR);
  await ada.call("client.boot");
  const ears = [old.listen(), ada.listen()];
  await Promise.all(ears.map((one) => one.ready()));
  for (let i = 0; i < 48; i++) { server.clock.advance(1000); await server.nobody().signIn("auth.login", right); }
  expect((await ada.call("auth.sessions")).count).toBe(50);
  expect(ears[0]!.socket.readyState).toBe(WebSocket.OPEN); // asking would be a use
  server.clock.advance(1000);
  const { browser: last } = await server.nobody().signIn("auth.login", right);
  expect(await ears[0]!.closed.promise).toEqual({ code: 4401, reason: "signed out" });
  expect((await ada.call("auth.sessions")).count).toBe(50);
  for (const one of [ada, last, ben]) await one.call("client.boot");
  expect(await old.fails("client.boot")).toEqual(OUT);
  expect(ears[1]!.socket.readyState).toBe(WebSocket.OPEN);
});

// ---- ending sessions

test("auth.logout ends this session only: its cookie, its stream and its pushes", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), { browser: other } = await server.nobody().signIn("auth.login", right), token = server.token(ada, ada);
  for (const [i, one] of [ada, other].entries()) await one.call("push.subscribe", { endpoint: `https://fcm.googleapis.com/${i}`, ...KEYS });
  const ears = [ada, other, token].map((one) => one.listen());
  await Promise.all(ears.map((one) => one.ready()));
  // So that this call would also note that the session is used, and send the cookie again.
  server.clock.advance(HOUR);
  expect(await server.told(async () => {
    const answer = await ada.raw("auth.logout");
    expect([answer.status, await answer.json(), answer.headers.getSetCookie()]).toEqual([200, {}, ["moot_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"]]);
  }, other)).toEqual([[]]);
  expect(await ears[0]!.closed.promise).toEqual({ code: 4401, reason: "signed out" });
  // The cookie is worth nothing, also to who kept it.
  for (const op of ["client.boot", "auth.logout"] as Op[]) expect(await ada.fails(op)).toEqual(OUT);
  for (const one of [other, token]) await one.call("client.boot");
  expect(ears.slice(1).map((one) => one.socket.readyState)).toEqual([WebSocket.OPEN, WebSocket.OPEN]);
  expect(server.sql("SELECT endpoint FROM push_subscriptions")).toEqual([{ endpoint: "https://fcm.googleapis.com/1" }]);
  const secure = await other.raw("auth.logout", {}, { "x-forwarded-proto": "https", cookie: `__Host-${other.headers.cookie}` });
  expect(secure.headers.get("set-cookie")).toBe("__Host-moot_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
});

test("auth.sessions lists your own, and auth.revoke_session ends one", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), bot = server.bot("bot", ada);
  server.clock.advance(1000);
  const { browser: phone } = await server.nobody().signIn("auth.login", right, { "user-agent": "Firefox on Linux" });
  const list = <T>(items: T[]) => ({ items, count: items.length, limit: 50, truncated: false, next_cursor: null });
  const [first, second] = server.sql<{ id: number }>("SELECT id FROM sessions WHERE user_id = ? ORDER BY id", ada.id) as [{ id: number }, { id: number }];
  const one = { id: first.id, user_agent: "a test", created_at: NOW, last_used_at: NOW, current: true }, two = { id: second.id, user_agent: "Firefox on Linux", created_at: NOW + 1000, last_used_at: NOW + 1000, current: false };
  expect(await ada.call("auth.sessions")).toEqual(list([two, one]));
  expect(await phone.call("auth.sessions")).toEqual(list([{ ...two, current: true }, { ...one, current: false }]));
  expect(await server.token(ada, ada).call("auth.sessions")).toEqual(list([two, { ...one, current: false }]));
  expect(await bot.call("auth.sessions")).toEqual(list([]));
  server.clock.advance(HOUR);
  await ada.call("client.boot"); // last used first
  expect((await ada.call("auth.sessions")).items.map(({ id }) => id)).toEqual([first.id, second.id]);

  const gone = no(404, "not_found", "That session doesn’t exist.");
  for (const [who, id] of [[ben, first.id], [bot, first.id], [ada, 999], [ada, 0]] as const) expect(await who.fails("auth.revoke_session", { session_id: id })).toEqual(gone);
  for (const wrong of [{}, { session_id: String(first.id) }, { session_id: 1.5 }]) expect((await ada.fails("auth.revoke_session", wrong)).code).toBe("invalid");
  const ears = phone.listen();
  await ears.ready();
  const answer = await ada.raw("auth.revoke_session", { session_id: second.id });
  expect([await answer.json(), answer.headers.get("set-cookie")]).toEqual([{}, null]);
  expect(await ears.closed.promise).toEqual({ code: 4401, reason: "signed out" });
  expect(await phone.fails("client.boot")).toEqual(OUT);
  expect(await ada.fails("auth.revoke_session", { session_id: second.id })).toEqual(gone);
  // The current one: then the cookie goes too.
  expect((await ada.raw("auth.revoke_session", { session_id: first.id })).headers.get("set-cookie")).toBe("moot_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
  expect(await ada.fails("client.boot")).toEqual(OUT);
});

test("auth.change_password signs out everywhere else", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), token = server.token(ada, ada), { browser: other } = await server.nobody().signIn("auth.login", right);
  const change = { current: PASSWORD, new: "another one!" };
  for (const [input, message, field] of [
    [{ ...change, current: "ten or morE" }, "That’s not your current password.", "current"], [{ ...change, current: "" }, "That’s not your current password.", "current"],
    [{ ...change, current: "x".repeat(201) }, "Use at most 200 characters.", "current"],
    [{ ...change, new: "x".repeat(9) }, "Use at least 10 characters.", "new"], [{ ...change, new: "x".repeat(201) }, "Use at most 200 characters.", "new"],
  ] as const) expect(await ada.fails("auth.change_password", input)).toEqual(no(400, "invalid", message, field));
  expect(await server.bot("bot", ada).fails("auth.change_password", change)).toEqual(no(403, "forbidden", "A bot cannot do this."));
  expect(await server.nobody().fails("auth.change_password", change)).toEqual(OUT);

  const ears = [ada, other, token].map((one) => one.listen());
  await Promise.all(ears.map((one) => one.ready()));
  expect(await server.told(async () => expect(await ada.call("auth.change_password", change)).toEqual({}), ada)).toEqual([[]]);
  expect(await ears[1]!.closed.promise).toEqual({ code: 4401, reason: "signed out" });
  expect(await other.fails("client.boot")).toEqual(OUT);
  for (const one of [ada, token]) await one.call("client.boot");
  expect([ears[0]!, ears[2]!].map((one) => one.socket.readyState)).toEqual([WebSocket.OPEN, WebSocket.OPEN]);
  expect(await server.nobody().fails("auth.login", right)).toEqual(WRONG);
  await server.nobody().signIn("auth.login", { handle: "ada", password: change.new });
  expect(server.sql("SELECT password_hash FROM users WHERE handle = 'ada'")).toEqual([{ password_hash: expect.stringMatching(HASH) }]);
  // With a token all sessions end: there is none to keep.
  await token.call("auth.change_password", { current: change.new, new: PASSWORD });
  expect(await ada.fails("client.boot")).toEqual(OUT);
  await token.call("client.boot");
});

test("two changes of a password at once: the second one no longer knows it", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), hashing = hold("hash");
  const both = ["another one!", "a third one!"].map((next) => ada.raw("auth.change_password", { current: PASSWORD, new: next }));
  await hashing.until(2);
  hashing.go();
  expect((await Promise.all(both)).map((one) => one.status).sort()).toEqual([200, 400]);
});

test("auth.reset_password ends every session and token, and its link works once", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), token = server.token(ben, ben), nobody = server.nobody();
  const link = tokenIn((await ada.call("user.reset_link", { user: "ben" })).url), next = "a new one, really";
  const hashing = spyOn(Bun.password, "hash");
  for (const wrong of ["nothing", "", link.slice(0, 42), `${link} `]) expect(await nobody.fails("auth.reset_password", { token: wrong, password: next })).toEqual(no(404, "not_found", "This reset link doesn’t work."));
  expect(await nobody.fails("auth.reset_password", { token: link, password: "too short" })).toEqual(no(400, "invalid", "Use at least 10 characters.", "password"));
  expect(await nobody.fails("auth.reset_password", { token: link, password: "x".repeat(201) })).toEqual(no(400, "invalid", "Use at most 200 characters.", "password"));
  expect(hashing).not.toHaveBeenCalled();
  await ben.call("client.boot"); // all works until the link is used

  const ears = [ben, token, ada].map((one) => one.listen());
  await Promise.all(ears.map((one) => one.ready()));
  expect(await server.told(async () => {
    const answer = await nobody.raw("auth.reset_password", { token: link, password: next });
    expect([answer.status, await answer.json(), answer.headers.get("set-cookie")]).toEqual([200, { handle: "ben" }, null]);
  }, ada)).toEqual([[]]);
  for (const one of ears.slice(0, 2)) expect(await one.closed.promise).toEqual({ code: 4401, reason: "signed out" });
  expect(ears[2]!.socket.readyState).toBe(WebSocket.OPEN);
  for (const one of [ben, token]) expect(await one.fails("client.boot")).toEqual(OUT);
  expect(server.sql("SELECT id FROM tokens")).toEqual([]);
  expect(await nobody.fails("auth.login", { handle: "ben", password: PASSWORD })).toEqual(WRONG);
  await nobody.signIn("auth.login", { handle: "ben", password: next });
  expect(await nobody.fails("auth.reset_password", { token: link, password: next })).toEqual(no(410, "gone", "This link has ended."));
});

test("two people with one reset link: one of them sets the password", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada");
  server.person("ben");
  const token = tokenIn((await ada.call("user.reset_link", { user: "ben" })).url), hashing = hold("hash");
  const both = ["the first one", "the second one"].map((password) => server.nobody().raw("auth.reset_password", { token, password }));
  await hashing.until(2);
  hashing.go();
  expect((await Promise.all(both)).map((one) => one.status).sort()).toEqual([200, 410]);
});

test("every way in which a reset link ends", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), cem = server.person("cem", "admin");
  server.person("ben");
  const link = async (by = ada) => tokenIn((await by.call("user.reset_link", { user: "ben" })).url);
  const ended = async (token: string) => expect(await server.nobody().fails("auth.reset_password", { token, password: "a new one, really" })).toEqual(no(410, "gone", "This link has ended."));
  // A newer one, from the command line too.
  const first = await link(), second = await link();
  await ended(first);
  const third = tokenIn(newResetLink(server.app.store, server.url, "@Ben"));
  await ended(second);
  // A day later.
  server.clock.advance(DAY - 1);
  const hashing = hold("hash"), last = server.nobody().raw("auth.reset_password", { token: third, password: "a new one, really" });
  await hashing.until(1);
  server.clock.advance(1); // while it is hashed
  hashing.go();
  expect((await last).status).toBe(410);
  jest.restoreAllMocks();
  await ended(third);
  // Whoever made it is no longer an admin, or gone.
  const fourth = await link(cem);
  await ada.call("user.set_role", { user: "cem", role: "member" });
  await ended(fourth);
  await ada.call("user.set_role", { user: "cem", role: "admin" });
  const fifth = await link(cem);
  await ada.call("user.deactivate", { user: "cem" });
  await ended(fifth);
  // The person is deactivated, also when they come back.
  const sixth = await link();
  await ada.call("user.deactivate", { user: "ben" });
  await ended(sixth);
  await ada.call("user.reactivate", { user: "ben" });
  await ended(sixth);
  expect(() => newResetLink(server.app.store, server.url, "cem")).toThrow("Cem is deactivated.");
  expect(() => newResetLink(server.app.store, server.url, "nobody")).toThrow("That person doesn’t exist.");
});

// ---- how long they work

test("whoever comes back within 90 days stays signed in", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), token = server.token(ada, ada);
  const boot = async (one: Client) => { const answer = await one.raw("client.boot"); return [answer.status, answer.headers.get("set-cookie")]; };
  const used = () => server.sql("SELECT s.last_used_at AS session, t.last_used_at AS token FROM sessions s, tokens t")[0];
  expect([await boot(ada), await boot(token)]).toEqual([[200, null], [200, null]]);
  expect(used()).toEqual({ session: NOW, token: NOW });
  // At most once an hour.
  server.clock.advance(HOUR - 1);
  expect([await boot(ada), await boot(token)]).toEqual([[200, null], [200, null]]);
  expect(used()).toEqual({ session: NOW, token: NOW });
  server.clock.advance(1);
  for (let i = 0; i < 2; i++) {
    expect(await boot(ada)).toEqual([200, `${ada.headers.cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=7776000`]);
    expect([await boot(ada), await boot(token)]).toEqual([[200, null], [200, null]]);
    const now = server.clock.now();
    expect(used()).toEqual({ session: now, token: now });
    server.clock.advance(90 * DAY - 1);
  }
  // A refused call is a use too.
  expect((await ada.raw("user.show", { user: "nobody" })).headers.get("set-cookie")).toStartWith(ada.headers.cookie!);
  server.clock.advance(90 * DAY);
  expect(await boot(ada)).toEqual([401, null]);
  expect((await token.call("auth.sessions")).items).toEqual([]);
  expect(await boot(token)).toEqual([200, null]); // a token has no end
  server.app.cleanUp();
  expect(server.sql("SELECT id FROM sessions")).toHaveLength(1);
  server.clock.advance(1);
  server.app.cleanUp();
  expect(server.sql("SELECT id FROM sessions")).toEqual([]);
});

test("a token is used by a file and by a stream too, and a session only by an operation", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), token = server.token(ada, ada), { url } = (await (await ada.upload("rack.txt", "a rack")).json()) as { url: string };
  const used = () => server.sql("SELECT s.last_used_at AS session, t.last_used_at AS token FROM sessions s, tokens t")[0];
  expect(used()).toEqual({ session: NOW, token: null });
  let ears: Listener | undefined;
  for (const use of [
    async (one: Client) => { expect((await one.upload("a.txt", "a")).status).toBe(200); },
    async (one: Client) => { expect((await one.fetch(url)).status).toBe(200); },
    async (one: Client) => { const heard = one.listen(); await heard.ready(); if (one === token) ears = heard; },
  ]) {
    server.clock.advance(HOUR);
    await use(ada);
    await use(token);
    expect(used()).toEqual({ session: NOW, token: server.clock.now() });
  }
  // A stream that stays open is looked up again and again.
  server.clock.advance(HOUR);
  server.app.store.write((tx) => tx.checks.add(ada.id));
  expect(used()).toEqual({ session: NOW, token: server.clock.now() });
  expect(ears!.socket.readyState).toBe(WebSocket.OPEN);
});

test("a call goes on when its use cannot be noted", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada");
  server.app.store.write((tx) => tx.run("CREATE TRIGGER stuck BEFORE UPDATE ON sessions BEGIN SELECT raise(ABORT, 'stuck'); END"));
  server.clock.advance(DAY);
  const answer = await ada.raw("client.boot");
  expect([answer.status, answer.headers.get("set-cookie")]).toEqual([200, null]);
  expect(server.logged).toEqual(["Cannot note that a session or token was used: internal"]);
});

// ---- the cookie, and other sites

test("the cookie fits the address, and only that one is read", async () => {
  await using server = await TestServer.start({ url: "https://chat.example.com" });
  server.person("ada");
  const nobody = server.nobody(), end = "; Path=/; HttpOnly; SameSite=Lax; Max-Age=7776000", host = "chat.example.com";
  for (const [headers, name, more] of [
    [{}, "moot_session", ""], [{ "x-forwarded-proto": "http" }, "moot_session", ""], [{ "x-forwarded-proto": "https" }, "__Host-moot_session", "; Secure"],
    [{ host, origin: `https://${host}` }, "__Host-moot_session", "; Secure"], [{ host: "Chat.Example.com", origin: `https://${host}` }, "__Host-moot_session", "; Secure"],
  ] as [Record<string, string>, string, string][]) {
    const { cookie, browser } = await nobody.signIn("auth.login", right, headers), [, value] = /=([A-Za-z0-9_-]{43});/.exec(cookie)!;
    expect(cookie).toBe(`${name}=${value}${end}${more}`);
    await browser.call("client.boot");
    // Under the other name it is not a session: a page on plain HTTP could have set it.
    const other = name === "moot_session" ? "__Host-moot_session" : "moot_session";
    expect((await browser.raw("client.boot", {}, { cookie: `${other}=${value}` })).status).toBe(401);
    expect((await browser.raw("client.boot", {}, { cookie: `x=1; ${other}=nothing;  ${name}=${value}; y=2` })).status).toBe(200);
  }
});

test("a request with a cookie must come from moot's own pages", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), cookie = ada.headers.cookie!, { origin } = ada.headers as { origin: string }, bearer = server.token(ada, ada).headers.authorization!;
  const other = "https://evil.example.com", port = new URL(origin).port, https = origin.replace("http:", "https:");
  const origins = [[undefined, undefined], [origin, true], [https, true], [other, false], [`http://127.0.0.1`, false], [`http://127.0.0.1:${Number(port) + 1}`, false], ["null", false], ["", false]] as const;
  const sites = [[undefined, undefined], ["same-origin", true], ["same-site", false], ["cross-site", false], ["none", false]] as const;
  const plain = (headers: Record<string, string | undefined>) => Object.fromEntries(Object.entries(headers).filter((one): one is [string, string] => one[1] !== undefined));
  const ask = (path: string, headers: Record<string, string>, body = "{}") => fetch(server.url + path, { method: "POST", body, headers: { "content-type": "application/json", ...headers } });
  for (const [from, fromFits] of origins) for (const [site, siteFits] of sites) {
    const said = plain({ origin: from, "sec-fetch-site": site });
    const fits = fromFits !== false && siteFits !== false && (fromFits ?? siteFits ?? false), seen = JSON.stringify(said);
    const answer = await ask("/api/v1/client.boot", { ...said, cookie });
    expect([seen, answer.status]).toEqual([seen, fits ? 200 : 403]);
    if (!fits) expect((await answer.json()) as object).toEqual({ error: { code: "forbidden", message: "This request came from another site.", field: null, retry_after: null } });
    // A bearer token may come from anywhere, and its cookie is ignored. Without either there is nothing to protect.
    expect((await ask("/api/v1/client.boot", { ...said, authorization: bearer, cookie })).status).toBe(200);
    expect((await ask("/api/v1/client.boot", { ...said, authorization: "Bearer moot_not-a-real-token", cookie })).status).toBe(401);
    expect((await ask("/api/v1/server.info", said)).status).toBe(200);
  }
  // The same for an operation that anyone may call, for an upload, and for a stream.
  const evil = { origin: other, cookie };
  expect((await ask("/api/v1/server.info", evil)).status).toBe(403);
  expect((await ask("/api/v1/auth.login", evil, JSON.stringify(right))).status).toBe(403);
  expect((await ask("/api/v1/files?name=a.txt", evil, "a")).status).toBe(403);
  expect((await ask("/api/v1/files?name=a.txt", { origin, cookie }, "a")).status).toBe(200);
  const upgrade = { connection: "upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "AAAAAAAAAAAAAAAAAAAAAA==" };
  for (const from of [evil, { cookie }]) expect((await fetch(`${server.url}/api/v1/events`, { headers: { ...upgrade, ...from } as Record<string, string> })).status).toBe(403);
  // A file is not checked this way: browsers say nothing for an image on plain HTTP.
  expect((await fetch(`${server.url}/files/1/a.txt`, { headers: { cookie } })).status).toBe(200);
});

test("a bearer token in every spelling, and what is none", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), secret = server.token(ada, ada).headers.authorization!.slice("Bearer ".length);
  const boot = async (headers: Record<string, string>) => (await fetch(`${server.url}/api/v1/client.boot`, { method: "POST", headers: { "content-type": "application/json", ...headers } })).status;
  for (const good of [`Bearer ${secret}`, `bearer ${secret}`, `BEARER  ${secret} `]) expect(await boot({ authorization: good })).toBe(200);
  for (const bad of [secret, "Bearer", "Bearer ", `Bearer ${secret.slice(5)}`, `Bearer ${secret}x`, `Basic ${secret}`]) expect(await boot({ authorization: bad })).toBe(401);
  // Another scheme, such as the password of a proxy in front, is not for moot.
  expect(await boot({ ...ada.headers, authorization: "Basic bWlhOng=" })).toBe(200);
});
