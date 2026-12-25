/** The stream, and what is on disk: testing.md, section 2.6, and contract.md, section 5. */
import { afterEach, describe, expect, test, vi } from "bun:test";
import { readdirSync } from "node:fs";
import type { Tx } from "../src/server/store";
import { version } from "../src/version";
import { type Client, type Listener, NOW, PASSWORD, TestServer, Wire } from "./server";

const DAY = 86_400_000;
type To = { channel?: number; user?: number };
/** Stores events as an operation does. Which ones there are, and for whom, is up to the test. */
const put = (server: TestServer, ...all: [name: string, to?: To][]) =>
  server.app.store.write((tx) => { for (const [name, to] of all) tx.emit("workspace.updated", { workspace: { name, general_id: 1, created_at: 0 } }, to); });
const sql = (server: TestServer, text: string) => server.app.store.write((tx) => { tx.run(text); });
const newest = (server: TestServer) => server.app.store.read((tx) => tx.one<{ seq: number }>("SELECT ifnull(max(seq), 0) AS seq FROM events")!.seq);
const stored = (frames: any[]) => frames.filter(({ type }) => type !== "ping" && type !== "presence" && type !== "typing");
const names = (frames: any[]) => stored(frames).map(({ data }) => data.workspace.name as string);
const seqs = (frames: any[]) => stored(frames).map(({ seq }) => seq as number);
/** What a client that comes back with `since` gets until it is up to date, and its new place. */
async function missed(one: Client, since?: number) {
  const ears = one.listen(since), ping = await ears.ready();
  ears.close();
  return { frames: ears.frames, place: ping.seq as number };
}
const listening = async (one: Client) => { const ears = one.listen(); await ears.ready(); return ears; };
/** Everything up to an event that everyone gets: so nothing that is not there is still to come. */
async function upToNow(server: TestServer, ears: Listener) {
  const name = `now ${newest(server)}`;
  put(server, [name]);
  await ears.until(({ data }) => data.workspace?.name === name);
  return stored(ears.frames).slice(0, -1);
}
const RESET = { code: 1000, reason: "reset" }, RESTARTING = { code: 1001, reason: "restarting" }, SIGNED_OUT = { code: 4401, reason: "signed out" }, DEACTIVATED = { code: 4401, reason: "deactivated" };

/** Five events, each for other people. Ada may see 1, 2 and 5, Ben all, the bot 1. */
function five(server: TestServer, ada: Client, ben: Client) {
  const secret = server.app.store.write((tx) => {
    const id = tx.add("INSERT INTO channels (kind, name, created_by, created_at) VALUES ('private', 'secret', ?, 1)", ben.id);
    tx.run("INSERT INTO members (channel_id, user_id, joined_at) VALUES (?, ?, 1)", id, ben.id);
    return id;
  }), from = newest(server);
  // The last one is as when Ben takes Ada out of the channel: she is not in it any more, and still hears it.
  put(server, ["everyone"], ["general", { channel: 1 }], ["secret", { channel: secret }], ["ben", { user: ben.id }], ["secret and ada", { channel: secret, user: ada.id }]);
  return from;
}

describe("coming back", () => {
  test("resume: exactly the missed events, in order", async () => {
    await using server = await TestServer.start({ disk: true });
    const ada = server.person("ada"), ben = server.person("ben"), bot = server.bot("robot", ada), from = five(server, ada, ben);
    const hers = await missed(ada, from);
    expect([names(hers.frames), seqs(hers.frames), hers.place]).toEqual([["everyone", "general", "secret and ada"], [1, 2, 5].map((n) => from + n), from + 5]);
    // The place of a reader moves on past what was for others.
    const his = await missed(ben, from + 2), its = await missed(bot, from + 1);
    expect([names(his.frames), his.place, names(its.frames), its.place]).toEqual([["secret", "ben", "secret and ada"], from + 5, [], from + 5]);

    await server.restart();
    // More than two pages, and every second one is for somebody else.
    put(server, ...Array.from({ length: 2100 }, (_, i): [string, To?] => ["many", i % 2 ? { user: ben.id } : undefined]));
    const many = await missed(ada, from + 5);
    expect([seqs(many.frames), many.place]).toEqual([Array.from({ length: 1050 }, (_, i) => from + 6 + 2 * i), from + 2105]);
    expect(seqs((await missed(ada, from + 2105)).frames)).toEqual([]);
  });
  test("without `since` the place is the newest event, and the first frames are who is there and a ping", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), { frames, place } = await missed(ada);
    expect(place).toBe(newest(server));
    expect(frames).toEqual([{ type: "presence", at: NOW, data: { active_user_ids: [] } }, { seq: place, type: "ping", at: NOW, data: { version } }]);
  });
  test("live events go to those they are for, and are the same as those from the database", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), ben = server.person("ben"), bot = server.bot("robot", ada), open = await Promise.all([ada, ben, bot].map(listening)), from = five(server, ada, ben);
    const got = await Promise.all(open.map((ears) => upToNow(server, ears)));
    expect(got.map((frames) => names(frames).filter((name) => !name.startsWith("now")))).toEqual([["everyone", "general", "secret and ada"], ["everyone", "general", "secret", "ben", "secret and ada"], ["everyone"]]);
    expect(stored((await missed(ben, from)).frames).slice(0, 5)).toEqual(got[1]!.slice(0, 5));
    expect(got[0]![0]).toEqual({ seq: from + 1, type: "workspace.updated", at: NOW, data: { workspace: { name: "everyone", general_id: 1, created_at: 0 } } });
  });
  test("reset: a place that is out of range", async () => {
    await using server = await TestServer.start({ disk: true });
    const ada = server.person("ada");
    for (const text of ["one", "two", "three"]) await ada.call("message.send", { channel: "general", text });
    const place = newest(server);
    server.clock.advance(31 * DAY);
    await server.restart(); // it cleans up, and keeps the newest one
    for (const since of [1, 0, place - 2, place + 1, 9_999_999_999]) {
      const ears = ada.listen(since);
      expect([since, await ears.closed.promise, ears.frames]).toEqual([since, RESET, [{ type: "reset", at: NOW + 31 * DAY, data: {} }]]);
      expect(await ada.call("event.list", { since })).toMatchObject({ reset: true, items: [], seq: place });
    }
    expect(seqs((await missed(ada, place - 1)).frames)).toEqual([place]);
    expect((await missed(ada, place)).place).toBe(place);
  });
  test("4400: a place that is no number", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), url = `${server.url.replace("http", "ws")}/api/v1/events`;
    for (const query of ["?since=", "?since=x", "?since=1.5", "?since=-1", "?since=99999999999999999999", "?since=%ff", "?since=1e3"]) {
      const socket = new WebSocket(url + query, { headers: ada.headers } as unknown as string[]), closed = Promise.withResolvers<{ code: number; reason: string }>();
      socket.onclose = ({ code, reason }) => { closed.resolve({ code, reason }); };
      expect([query, await closed.promise]).toEqual([query, { code: 4400, reason: "bad since" }]);
    }
  });
  test("boot, then the stream: 20 clients start while 200 messages are sent, and each ends with all of them once", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), ben = server.person("ben"), all = Array.from({ length: 200 }, (_, i) => i + 1);
    const write = async () => { for (let i = 0; i < 20; i++) await ben.call("message.send", { channel: "general", text: "one of many" }); };
    const read = async (start: number) => {
      const last = () => server.app.store.read((tx) => tx.one<{ id: number }>("SELECT ifnull(max(id), 0) AS id FROM messages")!.id);
      while (last() < start) await new Promise((go) => setImmediate(go));
      const boot = await ada.call("client.boot"), ears = ada.listen(boot.seq), [general] = boot.channels, seen = general!.last_message_id ?? 0;
      expect(general!.me).toMatchObject({ counted_to: seen, unread_count: Math.min(seen, 100) });
      const before = await ada.call("message.list", { channel: "general", before: seen + 1, limit: 200 });
      if (seen < 200) await ears.until(({ data }) => data.message?.id === 200); else await ears.ready();
      ears.close();
      expect([...before.items.map(({ id }) => id), ...stored(ears.frames).map(({ data }) => data.message.id as number)]).toEqual(all);
    };
    await Promise.all([...Array.from({ length: 10 }, write), ...Array.from({ length: 20 }, (_, i) => read(i * 9))]);
  });
  test("nothing falls between the stored and the live events", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), from = newest(server);
    put(server, ...Array.from({ length: 2000 }, (): [string] => ["older"]));
    const open = Array.from({ length: 20 }, () => ada.listen(from));
    for (let i = 0; i < 200; i++) { put(server, ["one of many"]); if (i % 5 === 0) await new Promise((go) => setImmediate(go)); }
    for (const ears of open) {
      await ears.until(({ seq, type }) => type !== "ping" && seq === from + 2200);
      expect(seqs(ears.frames)).toEqual(Array.from({ length: 2200 }, (_, i) => from + 1 + i));
    }
  });
});

describe("4401: a stream ends with its session", () => {
  test("an operation that ends one, each of them, and the other streams of that person stay", async () => {
    await using server = await TestServer.start({ demo: true });
    const ada = server.person("ada"), nobody = server.nobody();
    /** Ben has a browser that ends, and what stays. */
    const ends = async (what: string, open: Client[], act: () => Promise<unknown>, stay: Client[] = [], why = SIGNED_OUT) => {
      const ears = await Promise.all(open.map(listening)), others = await Promise.all(stay.map(listening));
      await act();
      for (const one of ears) expect([what, await one.closed.promise]).toEqual([what, why]);
      for (const one of open) expect([what, await one.listen().closed.promise]).toEqual([what, SIGNED_OUT]);
      await Promise.all(others.map((one) => upToNow(server, one)));
      for (const one of others) one.close();
    };
    const ben = server.person("ben"), other = server.session(ben), token = server.token(ben, ben);
    const id = async (one: Client) => (await one.call("auth.sessions")).items.find(({ current }) => current)!.id;
    const out = server.session(ben), revoked = server.session(ben), changed = server.session(ben), revokedId = await id(revoked);
    await ends("auth.logout", [out, out], () => out.call("auth.logout"), [other, token]);
    await ends("auth.revoke_session", [revoked], () => other.call("auth.revoke_session", { session_id: revokedId }), [other, token]);
    await ends("auth.change_password", [changed, ben], () => other.call("auth.change_password", { current: PASSWORD, new: PASSWORD }), [other, token]);
    const { items } = await other.call("token.list"), another = server.token(ben, ben);
    await ends("token.revoke", [token], () => other.call("token.revoke", { token_id: items[0]!.id }), [other, another]);
    const { url } = await ada.call("user.reset_link", { user: "ben" });
    await ends("auth.reset_password", [other, another], () => nobody.call("auth.reset_password", { token: url.split("#")[1]!, password: PASSWORD }));

    // A token that an admin made for a bot goes with the admin's role.
    const cleo = server.person("cleo", "admin"), robot = server.bot("robot", cleo), hers = server.token(robot, ada);
    await ends("user.set_role", [robot], () => ada.call("user.set_role", { user: "cleo", role: "member" }), [cleo, hers]);
    await ada.call("user.set_role", { user: "cleo", role: "admin" });
    const again = server.token(robot, cleo);
    await ends("user.deactivate, and the tokens they made", [again], async () => {
      const open = await listening(cleo);
      await ada.call("user.deactivate", { user: "cleo" });
      expect(await open.closed.promise).toEqual(DEACTIVATED);
    }, [hers]);
    await ends("user.deactivate of a bot", [hers], () => ada.call("user.deactivate", { user: "robot" }), [ada], DEACTIVATED);

    // The one used longest ago makes room for the 51st.
    const dan = server.person("dan"), stays: Client[] = [];
    for (let i = 1; i < 50; i++) { server.clock.advance(1000); stays.push(server.session(dan)); }
    server.clock.advance(1000);
    await ends("auth.login", [dan], () => nobody.call("auth.login", { handle: "dan", password: PASSWORD }), [stays[0]!]);
    expect(server.logged).toEqual([]);
  });
  test("nobody who is signed in opens one, and a session that is 90 days old is none", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada");
    expect(await server.nobody().listen(0).closed.promise).toEqual(SIGNED_OUT);
    server.clock.advance(90 * DAY - 1);
    (await listening(ada)).close();
    server.clock.advance(1);
    expect(await ada.listen().closed.promise).toEqual(SIGNED_OUT);
  });
  test("also while it still sends what was before", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), token = server.token(ada, ada), from = newest(server), long = "x".repeat(8000);
    put(server, ...Array.from({ length: 3000 }, (): [string] => [long])); // 24 MB: more than fits between the two
    const wire = Wire.stream(token, `?since=${from}`);
    await wire.until(() => wire.got.length > 0);
    wire.socket.pause();
    await ada.call("token.revoke", { token_id: 1 });
    wire.socket.resume();
    await wire.closed.promise;
    const { events, close } = wire.frames();
    expect([close, events.length < 3000, events.some(({ type }) => type === "ping")]).toEqual([SIGNED_OUT, true, false]);
  });
});

describe("the pings", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  /** Every 15 s, but here every 50 ms. */
  function quickly() {
    const real = setInterval;
    vi.stubGlobal("setInterval", (work: () => void, ms: number) => real(work, ms === 15_000 ? 50 : ms));
  }
  test("move the place on past what was for others, and end a session that nobody has spoken of", async () => {
    quickly();
    await using server = await TestServer.start();
    const ada = server.person("ada"), ben = server.person("ben"), ears = await listening(ada);
    put(server, ["ben", { user: ben.id }]);
    const place = newest(server);
    expect(await ears.until(({ seq }) => seq === place)).toMatchObject({ type: "ping", data: { version } });
    expect(stored(ears.frames)).toEqual([]);
    sql(server, "DELETE FROM sessions");
    expect(await ears.closed.promise).toEqual(SIGNED_OUT);
  });
  test("a client that answers none of them is gone, and one that only answers stays", async () => {
    quickly();
    await using server = await TestServer.start();
    const ada = server.person("ada"), silent = Wire.stream(server.token(ada, ada)), ears = await listening(ada);
    await silent.closed.promise;
    expect(silent.frames().events.filter(({ type }) => type === "ping")).toHaveLength(3); // and not a fourth
    const heard = ears.frames.length;
    await vi.waitFor(() => { expect(ears.frames.length).toBeGreaterThan(heard + 5); });
    expect([ears.socket.readyState, server.app.hub.size]).toEqual([WebSocket.OPEN, 1]);
  });
  test("a database that cannot be read is no sign-out, and no new stream starts", async () => {
    quickly();
    await using server = await TestServer.start();
    const ada = server.person("ada"), ears = await listening(ada);
    sql(server, "ALTER TABLE sessions RENAME TO away");
    expect(await ada.listen().closed.promise).toEqual(RESTARTING);
    const heard = ears.frames.length;
    await vi.waitFor(() => { expect(ears.frames.length).toBeGreaterThan(heard + 3); });
    sql(server, "ALTER TABLE away RENAME TO sessions");
    await upToNow(server, ears);
    expect(server.logged).toEqual([expect.stringContaining("A stream could not start")]);
  });
});

describe("one client does not harm another", () => {
  test("4408: a slow reader is cut off, the others are not delayed, and it reads on from its place", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), ben = server.person("ben"), token = server.token(ada, ada), slow = Wire.stream(token), quick = await listening(ben), from = newest(server), long = "x".repeat(8000);
    await slow.until(() => slow.text.includes('"type":"ping"'));
    slow.socket.pause();
    for (let i = 1; i <= 30; i++) {
      put(server, ...Array.from({ length: 100 }, (): [string] => [long]));
      await quick.until(({ seq, type }) => type !== "ping" && seq === from + i * 100); // before the next hundred is written
    }
    slow.socket.resume();
    await slow.closed.promise;
    const { events, close } = slow.frames(), got = seqs(events), last = got.at(-1)!;
    expect(close).toEqual({ code: 4408, reason: "too slow" });
    expect(got).toEqual(Array.from({ length: got.length }, (_, i) => from + 1 + i));
    expect(last).toBeLessThan(from + 3000);
    const rest = await missed(ada, last);
    expect([seqs(rest.frames).length, rest.place]).toEqual([from + 3000 - last, from + 3000]);
  });
  test("4429: the 21st stream of one person, and one that ends makes room", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), token = server.token(ada, ada), ben = server.person("ben");
    const open = await Promise.all(Array.from({ length: 20 }, (_, i) => listening(i % 2 ? ada : token)));
    expect(await ada.listen().closed.promise).toEqual({ code: 4429, reason: "too many streams" });
    (await listening(ben)).close();
    open[0]!.close();
    await open[0]!.closed.promise;
    await vi.waitFor(async () => { const ears = ada.listen(); await Promise.race([ears.ready(), ears.closed.promise.then(() => { throw new Error("no room"); })]); });
  });
  test("what a client says is ignored, up to 4 KB", async () => {
    await using server = await TestServer.start();
    const ears = await listening(server.person("ada"));
    for (const said of ["", "{", '{"type":"message.created"}', "x".repeat(4096)]) ears.socket.send(said);
    await upToNow(server, ears);
    ears.socket.send("x".repeat(4097));
    await ears.closed.promise;
    await vi.waitFor(() => { expect(server.app.hub.size).toBe(0); });
    expect(server.logged).toEqual([]);
  });
  test("1001: the server stops", async () => {
    const server = await TestServer.start();
    const ada = server.person("ada"), open = await Promise.all([ada, server.token(ada, ada)].map(listening));
    server.app.stop();
    for (const ears of open) expect(await ears.closed.promise).toEqual(RESTARTING);
    expect(await ada.listen().closed.promise).toEqual(RESTARTING);
    await server.stop();
  });
});

describe("a failed operation writes nothing", () => {
  test("an error between the message and its event takes both back", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), ears = await listening(ada), hello = { channel: "general", text: "Hello", nonce: "1" }, before = newest(server);
    sql(server, "CREATE TRIGGER breaks BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'on purpose'); END");
    expect(await ada.fails("message.send", hello)).toEqual({ status: 500, code: "internal", message: "That didn’t work. Try again.", field: null, retry_after: null });
    expect((await ada.call("message.list", { channel: "general" })).items).toEqual([]);
    expect(server.logged).toEqual([expect.stringMatching(/^message\.send failed: .*on purpose/)]);
    sql(server, "DROP TRIGGER breaks");
    // The same one again: nothing of the first try is in its way, not even a number.
    const sent = await ada.call("message.send", hello);
    expect((await upToNow(server, ears)).map(({ seq, data }) => [seq, data.message])).toEqual([[before + 1, sent]]);
  });
  test("a write that breaks leaves no event and no lock", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), ears = await listening(ada), { store } = server.app;
    const half = (then: (tx: Tx) => void) => () => store.write((tx) => { tx.emit("workspace.updated", { workspace: { name: "failed", general_id: 1, created_at: 0 } }); tx.run("UPDATE workspace SET name = 'failed'"); then(tx); });
    expect(half((tx) => tx.run("UPDATE no_such SET x = 1"))).toThrow("no such table");
    expect(half(() => { throw new Error("on purpose"); })).toThrow("on purpose");
    expect(half(() => { store.write(() => {}); })).toThrow("a write inside a write");
    expect(await upToNow(server, ears)).toEqual([]);
    expect((await ada.call("client.boot")).workspace.name).toBe("Harbour Bikes");
  });
  test("disk full: writing says so, reading goes on, and so does writing when there is room again", async () => {
    await using server = await TestServer.start({ disk: true });
    const ada = server.person("ada"), full = { status: 503, code: "unavailable", message: "The server’s disk is full. Ask the person who runs it to make room.", field: null, retry_after: null } as const;
    await ada.call("message.send", { channel: "general", text: "before" });
    server.clock.advance(2 * 3_600_000); // using the session wants to write too
    server.app.store.setMaxPages(1);
    expect(await ada.fails("message.send", { channel: "general", text: "x".repeat(8000) })).toEqual(full);
    // What still fits on the pages there are is no trouble. It ends when they are full too.
    let uploaded = 0;
    for (; ; uploaded++) {
      const answer = await ada.upload(`${"n".repeat(190)}.txt`, `file ${uploaded}`);
      if (answer.status === 200) continue;
      expect([answer.status, await answer.json()]).toEqual([503, { error: { code: full.code, message: full.message, field: null, retry_after: null } }]);
      break;
    }
    const files = readdirSync(server.app.files.dir, { recursive: true, encoding: "utf8" });
    expect([files.filter((name) => name.length > 40).length, files.filter((name) => name.startsWith("tmp/"))]).toEqual([uploaded, []]);
    expect((await ada.call("message.list", { channel: "general" })).items.map(({ text }) => text)).toEqual(["before"]);
    server.app.store.setMaxPages(1_000_000);
    await ada.call("message.send", { channel: "general", text: "after" });
    expect((await ada.call("message.list", { channel: "general" })).count).toBe(2);
    expect(server.logged.filter((line) => !/^(message\.send: |Cannot note that a session or token was used: unavailable)/.test(line))).toEqual([]);
  });
});

describe("what is not stored", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  test("typing: the others in the channel hear it, and it leaves nothing behind", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), ben = server.person("ben"), cleo = server.person("cleo"), before = newest(server);
    const { id } = await ada.call("channel.create", { name: "plans" });
    await ada.call("channel.add_member", { channel: id, user: "ben" });
    const [hers, his, others] = await Promise.all([ada, ben, cleo].map(listening)) as [Listener, Listener, Listener], place = newest(server);
    expect(place).toBeGreaterThan(before);
    await ada.call("typing.start", { channel: id });
    expect(await his.until(({ type }) => type === "typing")).toEqual({ type: "typing", at: NOW, data: { channel_id: id, user_id: ada.id } });
    await Promise.all([hers, others].map((ears) => upToNow(server, ears)));
    expect([hers, others].flatMap((ears) => ears.frames.filter(({ type }) => type === "typing"))).toEqual([]);
    expect(newest(server)).toBe(place + 2);
  });

  const lists = (ears: Listener) => ears.frames.filter(({ type }) => type === "presence").map(({ data }) => data.active_user_ids as number[]);
  /** Presence counts real time. This is some of it, gone by. */
  let gone = 0;
  const real = performance.now.bind(performance), pass = (ms: number) => { gone += ms; vi.spyOn(performance, "now").mockImplementation(() => real() + gone); };

  test("presence: whoever says so and has a stream is there, and everyone hears the whole list when it changes", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), ben = server.person("ben"), robot = server.bot("robot", ada), hers = await listening(ada);
    // Without a stream it is not enough to say so.
    await ben.call("presence.set", { state: "active" });
    const his = await listening(ben);
    await hers.until(({ data }) => data.active_user_ids?.length === 1);
    await ada.call("presence.set", { state: "active" });
    await ada.call("presence.set", { state: "active" }); // no news
    await his.until(({ data }) => data.active_user_ids?.length === 2);
    expect((await robot.call("client.boot")).active_user_ids).toEqual([ada.id, ben.id]);
    await ben.call("presence.set", { state: "away" });
    await upToNow(server, hers);
    expect(lists(hers)).toEqual([[], [ben.id], [ada.id, ben.id], [ada.id]]);
    expect(await robot.fails("presence.set", { state: "active" })).toMatchObject({ code: "forbidden" });
    // A new stream hears it just before its first ping.
    expect((await missed(robot)).frames.map(({ type, data }) => [type, data.active_user_ids])).toEqual([["presence", [ada.id]], ["ping", undefined]]);
  });
  test("presence: a reload does not show, being gone for 10 seconds does, and so does 10 minutes without a word", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), ben = server.person("ben"), hers = await listening(ada), first = await listening(ben), { presence, hub } = server.app;
    await ben.call("presence.set", { state: "active" });
    const leaves = async (ears: Listener) => { ears.close(); await vi.waitFor(() => { expect(hub.has(ben.id)).toBe(false); }); };
    await leaves(first);
    const second = await listening(ben);
    pass(9_000);
    expect(presence.active()).toEqual([ben.id]);
    await leaves(second);
    pass(5_000);
    expect(presence.active()).toEqual([ben.id]);
    pass(10_001);
    expect(presence.active()).toEqual([]);
    const third = await listening(ben); // it looks again, and tells
    await ben.call("presence.set", { state: "active" });
    expect([presence.isRecent(ben.id), presence.isRecent(ada.id)]).toEqual([true, false]);
    pass(2 * 60_000);
    expect([presence.isRecent(ben.id), presence.active()]).toEqual([false, [ben.id]]);
    pass(8 * 60_000);
    expect(presence.active()).toEqual([]);
    await ada.call("presence.set", { state: "active" });
    await hers.until(({ data }) => data.active_user_ids?.includes(ada.id));
    expect(lists(hers).at(-1)).toEqual([ada.id]);
    third.close();
  });
  test("presence: whoever is deactivated is gone at once", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), ben = server.person("ben"), hers = await listening(ada), his = await listening(ben);
    await ben.call("presence.set", { state: "active" });
    await ada.call("user.deactivate", { user: "ben" });
    expect(await his.closed.promise).toEqual(DEACTIVATED);
    await upToNow(server, hers);
    expect(lists(hers)).toEqual([[], [ben.id], []]);
  });
});
