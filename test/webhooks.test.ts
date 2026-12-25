/** Webhooks: contract.md, section 8. */
import { describe, expect, test } from "bun:test";
import { version } from "../src/version";
import { type Client, heard, NOW, TestServer, types } from "./server";

const start = async (options: Parameters<typeof TestServer.start>[0] = {}) => {
  const server = await TestServer.start(options), ada = server.person("ada"), ben = server.person("ben");
  server.app.webhooks.again = [2];
  return { server, ada, ben, [Symbol.asyncDispose]: () => server.stop() };
};
type Team = Awaited<ReturnType<typeof start>>;
const say = (who: Client, text: string, channel: string | number = "general") => who.call("message.send", { channel, text });
const until = async (fits: () => unknown) => { for (const end = performance.now() + 3000; !fits();) { if (performance.now() > end) throw new Error("it did not happen"); await Bun.sleep(1); } };

describe("webhook.create", () => {
  test("an incoming one makes a bot in the channel, and shows its address once", async () => {
    await using s = await start();
    let made: any;
    const [hers, his] = await heard(s.server, [s.ada, s.ben], async () => { made = await s.ada.call("webhook.create", { kind: "incoming", name: " Build \n Bot ", channel: "#general" }); });
    const { webhook, url, secret } = made, bot = await s.ada.call("user.show", { user: "build-bot" });
    expect(webhook).toEqual({ id: 1, kind: "incoming", name: "Build Bot", channel_id: 1, user_id: bot.id, url: null, created_by: s.ada.id, created_at: NOW });
    expect([url.startsWith(`${s.server.url}/hooks/`), url.split("/").at(-1), secret]).toEqual([true, expect.stringMatching(/^[\w-]{43}$/), null]);
    expect(bot).toMatchObject({ kind: "bot", name: "Build Bot", role: "member" });
    expect([types(hers!), types(his!)]).toEqual([["user.created", "member.joined"], ["user.created", "member.joined"]]);
    expect(hers![1]!.data).toMatchObject({ user_id: bot.id, by_id: s.ada.id });
    expect((await s.server.token(bot.id, s.ada).call("event.list", { since: 1 })).items.some(({ type }) => type === "read.updated")).toBe(true);
    const list = await s.ada.call("webhook.list");
    expect(list).toEqual({ items: [webhook], count: 1, limit: 50, truncated: false, next_cursor: null });
    expect(JSON.stringify(s.server.app.store.read((tx) => [tx.all("SELECT hex(hash), * FROM webhooks"), tx.all("SELECT * FROM events")]))).not.toContain(url.split("/").at(-1));
    expect(await s.ada.fails("token.create", { name: "x", user: "build-bot" })).toMatchObject({ status: 400, message: "A webhook’s bot has no tokens." });
  });
  test("its handle is made from its name, and is one that nobody has", async () => {
    await using s = await start();
    await s.ada.call("channel.create", { name: "plans" });
    const handles: string[] = [];
    for (const name of ["Ben", "ben", "CI / CD!", "42 is the answer", "🚲🚲", "123", "Channel", "Zoë", "a".repeat(80), "a".repeat(40), "x.y_z-"]) {
      const { webhook } = await s.ada.call("webhook.create", { kind: "incoming", name, channel: "plans" });
      handles.push((await s.ada.call("user.show", { user: webhook.user_id! })).handle);
    }
    expect(handles).toEqual(["ben-2", "ben-3", "ci---cd", "is-the-answer", "hook", "hook-2", "channel-2", "zo", "a".repeat(32), `${"a".repeat(30)}-2`, "x.y_z"]);
  });
  test("an outgoing one gets a key, and is called after its host", async () => {
    await using s = await start();
    const got = await s.ada.hears(async () => {
      const { webhook, url, secret } = await s.ada.call("webhook.create", { kind: "outgoing", url: "http://127.0.0.1:1/a?b=c" });
      expect(webhook as unknown).toEqual({ id: 1, kind: "outgoing", name: "127.0.0.1:1", channel_id: null, user_id: null, url: "http://127.0.0.1:1/a?b=c", created_by: s.ada.id, created_at: NOW });
      expect([url, secret]).toEqual([null, expect.stringMatching(/^[\w-]{43}$/)]);
      expect(await (await s.ada.raw("webhook.list")).text()).not.toContain(secret!);
      expect((await s.ada.call("webhook.create", { kind: "outgoing", name: "CI", url: "https://ci.example/x" })).webhook.name).toBe("CI");
    });
    expect(got).toEqual([]);
  });
  test("only by an admin with a browser, in a channel that they are in", async () => {
    await using s = await start();
    const incoming = { kind: "incoming", name: "CI", channel: "general" }, outgoing = { kind: "outgoing", url: "https://ci.example/" };
    for (const [op, input] of [["webhook.create", incoming], ["webhook.create", outgoing], ["webhook.list", {}], ["webhook.delete", { webhook_id: 1 }]] as const) {
      for (const who of [s.ben, s.server.token(s.ben, s.ben), s.server.bot(`bot-${op.slice(8)}-${"kind" in input ? input.kind : ""}`.replace(/-$/, ""), s.ada)]) expect(await who.fails(op, input)).toMatchObject({ status: 403, message: "Only an admin can do this." });
    }
    expect(await s.server.token(s.ada, s.ada).fails("webhook.create", outgoing)).toMatchObject({ status: 403, message: "Sign in with a browser to do this." });
    await s.ben.call("channel.create", { name: "plans" });
    await s.ada.call("channel.create", { name: "old" });
    await s.ada.call("channel.archive", { channel: "old" });
    const dm = await s.ada.call("dm.open", { users: ["ben"] });
    for (const [input, status, field] of [
      [{ ...incoming, channel: "plans" }, 403, null], [{ ...incoming, channel: "old" }, 409, null], [{ ...incoming, channel: "none" }, 404, null], [{ ...incoming, channel: dm.id }, 400, "channel"], [{ ...incoming, channel: null }, 400, "channel"],
      [{ ...incoming, name: null }, 400, "name"], [{ ...incoming, name: "x".repeat(81) }, 400, "name"], [{ ...incoming, url: "https://ci.example/" }, 400, "url"], [{ ...incoming, kind: "both" }, 400, null],
      [{ kind: "outgoing" }, 400, "url"], [{ ...outgoing, channel: "general" }, 400, "channel"], [{ ...outgoing, name: " " }, 400, "name"],
      ...["", "ci.example", "ftp://ci.example/", "file:///etc/passwd", "javascript:alert(1)", "https://", "https://a:b@ci.example/"].map((url) => [{ ...outgoing, url }, 400, "url"]),
    ] as [object, number, string | null][]) expect([input, await s.ada.fails("webhook.create", input)]).toMatchObject([input, { status, field }]);
    expect((await s.ada.call("webhook.list")).items).toEqual([]);
    expect((await s.ada.call("user.list")).items.filter(({ name }) => name === "CI")).toEqual([]);
  });
  test("50 of them", async () => {
    await using s = await start();
    for (let i = 0; i < 50; i++) await s.ada.call("webhook.create", { kind: "outgoing", url: "http://127.0.0.1:1/" });
    for (const input of [{ kind: "outgoing", url: "http://127.0.0.1:1/" }, { kind: "incoming", name: "CI", channel: 1 }]) expect(await s.ada.fails("webhook.create", input)).toMatchObject({ status: 409, code: "conflict" });
    expect((await s.ada.call("webhook.list")).count).toBe(50);
    await s.ada.call("webhook.delete", { webhook_id: 50 });
    expect((await s.ada.call("webhook.create", { kind: "incoming", name: "CI", channel: 1 })).webhook.kind).toBe("incoming");
  });
});

describe("an incoming webhook", () => {
  const incoming = async (s: Team, channel = "general") => {
    const { webhook, url } = await s.ada.call("webhook.create", { kind: "incoming", name: "Deploys", channel });
    const post = (body: unknown, headers: Record<string, string> = {}) => fetch(url!, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers });
    return { ...webhook, address: url!, post, refused: async (body: unknown) => { const answer = await post(body), { error } = (await answer.json()) as { error: object }; return { status: answer.status, ...error }; } };
  };
  test("posts as its bot, and is heard like anybody", async () => {
    await using s = await start();
    const hook = await incoming(s), ears = s.ben.listen();
    await ears.ready();
    const answer = await hook.post({ text: "Build 212 passed, @ben", username: "ci", icon_emoji: ":ship:", blocks: [{ type: "section" }] });
    expect([answer.status, await answer.text(), answer.headers.get("content-type")]).toEqual([200, "ok", "text/plain; charset=utf-8"]);
    const { data } = await ears.until((frame) => frame.type === "message.created");
    expect(data.message).toMatchObject({ user_id: hook.user_id, channel_id: 1, text: "Build 212 passed, @ben", mentions: [s.ben.id], notifies: [s.ben.id], nonce: null });
    // As a form sends it too: Slack's senders say many things about their JSON.
    expect((await hook.post('{"text":"again"}', { "content-type": "application/x-www-form-urlencoded", origin: "http://evil.example" })).status).toBe(200);
    expect((await fetch(hook.address)).status).toBe(404);
    expect((await fetch(hook.address, { method: "PUT", body: "{}" })).status).toBe(404);
  });
  test("Slack’s links and signs become Markdown", async () => {
    await using s = await start();
    const hook = await incoming(s);
    for (const [slack, text] of [
      ["<https://x.example/a?b=1|Build 212> passed", "[Build 212](https://x.example/a?b=1) passed"], ["<http://x.example|a> and <https://y.example|b>", "[a](http://x.example) and [b](https://y.example)"], ["<https://x.example>", "<https://x.example>"],
      ["a &lt;b&gt; &amp; c", "a <b> & c"], ["&amp;lt;", "&lt;"], ["<https://x.example/?a=1&amp;b=2|x &gt; y>", "[x > y](https://x.example/?a=1&b=2)"], ["&lt;https://x.example|no link&gt;", "<https://x.example|no link>"],
      ["<javascript:alert(1)|x>", "<javascript:alert(1)|x>"], ["*bold* _it_ <!channel> :ship:", "*bold* _it_ <!channel> :ship:"], ["\r\none\rtwo \n", "one\ntwo"],
    ]) {
      expect((await hook.post({ text: slack })).status).toBe(200);
      expect((await s.ada.call("message.list", { channel: 1, limit: 1 })).items[0]!.text).toBe(text!);
    }
  });
  test("a long text is cut", async () => {
    await using s = await start();
    const hook = await incoming(s), last = async () => (await s.ada.call("message.list", { channel: 1, limit: 1 })).items[0]!.text;
    await hook.post({ text: "🚲".repeat(8000) });
    expect(await last()).toBe("🚲".repeat(8000));
    await hook.post({ text: "🚲".repeat(8001) });
    expect(await last()).toBe(`${"🚲".repeat(7999)}…`);
    await hook.post({ text: "&amp;".repeat(8000) }); // counted as it is shown
    expect(await last()).toBe("&".repeat(8000));
    expect(await hook.refused({ text: "x".repeat(300_000) })).toMatchObject({ status: 413, code: "too_large" });
  });
  test("what it answers when it cannot", async () => {
    await using s = await start();
    await s.ada.call("channel.create", { name: "plans" });
    await s.ada.call("channel.create", { name: "secret", kind: "private" });
    const hook = await incoming(s, "plans"), hidden = await incoming(s, "secret");
    for (const body of ["", "not json", "[]", "null", "5", '"text"', {}, { text: null }, { text: 5 }, { text: ["x"] }, { text: "" }, { text: " \n" }, '{"text":"\xff'])
      expect([body, await hook.refused(body)]).toMatchObject([body, { status: 400, code: "invalid" }]);
    for (const token of ["", "x", "%00", `${hook.address.slice(-43)}x`, hook.address.slice(-43).toLowerCase() === hook.address.slice(-43) ? "y" : hook.address.slice(-43).toLowerCase()]) {
      const answer = await fetch(`${s.server.url}/hooks/${token}`, { method: "POST", body: "not json" });
      expect([answer.status, ((await answer.json()) as { error: { code: string } }).error.code]).toEqual([404, "not_found"]);
    }
    await s.ada.call("channel.archive", { channel: "plans" });
    expect(await hook.refused({ text: "x" })).toMatchObject({ status: 409, code: "conflict", message: "#plans is archived." });
    await s.ada.call("channel.unarchive", { channel: "plans" });
    // Taken out: the same answer for a private channel, where the bot can see nothing any more.
    for (const [one, channel] of [[hook, "plans"], [hidden, "secret"]] as const) {
      expect((await one.post({ text: "x" })).status).toBe(200);
      await s.ada.call("channel.remove_member", { channel, user: one.user_id! });
      expect(await one.refused({ text: "x" })).toMatchObject({ status: 403, code: "forbidden" });
      await s.ada.call("channel.add_member", { channel, user: one.user_id! });
      expect((await one.post({ text: "x" })).status).toBe(200);
    }
    await s.ada.call("user.deactivate", { user: hook.user_id! });
    expect(await hook.refused({ text: "x" })).toMatchObject({ status: 404, code: "not_found" });
    expect(s.server.logged).toEqual([]);
  });
  test("deleted, its bot is deactivated and in no channel, and what it wrote stays", async () => {
    await using s = await start();
    const hook = await incoming(s);
    await s.ada.call("channel.create", { name: "plans" });
    await s.ada.call("channel.add_member", { channel: "plans", user: hook.user_id! });
    await hook.post({ text: "Build 212 passed" });
    const [his] = await heard(s.server, [s.ben], async () => { expect(await s.ada.call("webhook.delete", { webhook_id: hook.id })).toEqual({}); });
    expect(his as unknown).toEqual([{ type: "user.deactivated", data: { user: await s.ada.call("user.show", { user: hook.user_id! }) } }]);
    expect(his![0]!.data.user.deactivated_at).toBe(NOW);
    expect(s.server.app.store.read((tx) => tx.all("SELECT * FROM members WHERE user_id = ?", hook.user_id))).toEqual([]);
    expect((await s.ben.call("message.list", { channel: 1 })).items.map(({ text }) => text)).toEqual(["Build 212 passed"]);
    expect(await hook.refused({ text: "x" })).toMatchObject({ status: 404, code: "not_found" });
    for (const webhook_id of [hook.id, 999, 0]) expect(await s.ada.fails("webhook.delete", { webhook_id })).toMatchObject({ status: 404, code: "not_found" });
    // The handle stays taken, so that nobody can pass for it.
    expect((await s.ada.call("user.show", { user: (await incoming(s)).user_id! })).handle).toBe("deploys-2");
  });
  test("has a limit of its own", async () => {
    await using s = await start({ limits: true });
    const hook = await incoming(s), other = await incoming(s), answers = await Promise.all(Array.from({ length: 40 }, () => hook.post({ text: "x" })));
    const late = answers.filter(({ status }) => status === 429);
    expect(late.length).toBeGreaterThanOrEqual(8); // 30, and one more each second
    expect(Number(late[0]!.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect((await other.post({ text: "x" })).status).toBe(200);
  });
});

/** What an outgoing webhook posts to. */
class Receiver {
  readonly got: { headers: Headers; body: string; seq: number; type: string; data: any }[] = [];
  /** What it says to each. */
  answer: (event: { seq: number; type: string; data: any }) => Response | Promise<Response> = () => new Response("a body that nobody reads", { status: 200 });
  readonly #server = Bun.serve({
    hostname: "127.0.0.1", port: 0, development: false,
    fetch: async (req) => { const body = await req.text(), event = JSON.parse(body); this.got.push({ headers: req.headers, body, ...event }); return this.answer(event); },
  });
  readonly url = `http://127.0.0.1:${this.#server.port}/events`;
  get texts() { return this.got.filter(({ type }) => type.startsWith("message.")).map(({ data }) => data.message.text); }
  /** Until this text has come. */
  async hears(text: string) { await until(() => this.texts.includes(text)); }
  async [Symbol.asyncDispose]() { await this.#server.stop(true); }
}
const outgoing = async (who: Client, to: Receiver) => { const { webhook, secret } = await who.call("webhook.create", { kind: "outgoing", url: to.url }); return { id: webhook.id, secret: secret! }; };
const cursor = ({ server }: Team, id: number) => server.app.store.read((tx) => tx.one<{ seq: number }>("SELECT cursor_seq AS seq FROM webhooks WHERE id = ?", id)!.seq);
const newest = ({ server }: Team) => server.app.store.read((tx) => tx.one<{ seq: number }>("SELECT max(seq) AS seq FROM events")!.seq);

describe("an outgoing webhook", () => {
  test("gets every event that everyone may see, in order, as it is on the stream, and signed", async () => {
    await using s = await start();
    await using to = new Receiver();
    await say(s.ada, "Before");
    const { secret } = await outgoing(s.ada, to), since = newest(s);
    // Nothing of a private channel, of a direct message, or of one person's own place.
    await s.ada.call("channel.create", { name: "secret", kind: "private" });
    await say(s.ada, "hidden 1", "secret");
    await s.ada.call("channel.add_member", { channel: "secret", user: "ben" });
    const { id: dm } = await s.ada.call("dm.open", { users: ["ben"] });
    await say(s.ada, "hidden 2", dm);
    await s.ben.call("channel.mark_read", { channel: 1 });
    await s.ben.call("channel.set_notify", { channel: 1, notify: "all" });
    await s.ben.call("user.update", { notify: "all" });
    // And all of this.
    await s.ben.call("channel.create", { name: "plans" });
    const { id: message_id } = await say(s.ben, "One", "plans");
    await s.ben.call("message.react", { message_id, emoji: "🎉" });
    await s.ada.call("workspace.update", { name: "Harbour" });
    await s.ben.call("channel.leave", { channel: "plans" });
    await say(s.ada, "Last");
    await to.hears("Last");
    expect(types(to.got)).toEqual(["channel.created", "member.joined", "message.created", "reaction.added", "workspace.updated", "member.left", "message.created"]);
    expect(JSON.stringify(to.got)).not.toMatch(/hidden|secret/);
    const seqs = to.got.map(({ seq }) => seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    const last = to.got.at(-1)!, same = (await s.ada.call("event.list", { since })).items.at(-1);
    expect(JSON.parse(last.body)).toEqual(same);
    expect(last.body).toStartWith(`{"seq":${last.seq},"type":"message.created","at":${NOW},"data":{`);
    for (const { headers, body, type } of to.got) {
      expect([headers.get("content-type"), headers.get("user-agent"), headers.get("x-moot-event")]).toEqual(["application/json", `moot/${version}`, type]);
      const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(headers.get("x-moot-signature")!)!;
      expect(Math.abs(Number(t) - Date.now() / 1000)).toBeLessThan(60);
      expect(v1).toBe(new Bun.CryptoHasher("sha256", secret).update(`${t}.${body}`).digest("hex"));
    }
  });
  test("tries the same event again until it is taken, and the later ones wait", async () => {
    await using s = await start();
    await using to = new Receiver();
    const { id } = await outgoing(s.ada, to), before = cursor(s, id);
    let left = 3;
    to.answer = () => new Response(null, { status: left-- > 0 ? [500, 404, 199 + 105][left]! : 204 });
    await say(s.ada, "One");
    await say(s.ada, "Two");
    await to.hears("Two");
    expect(to.texts).toEqual(["One", "One", "One", "One", "Two"]);
    await until(() => cursor(s, id) === newest(s));
    expect(cursor(s, id)).toBeGreaterThan(before);
    expect(s.server.logged.length).toBe(3); // one line each, without the address or a word of the message
    expect(s.server.logged.join()).not.toMatch(/127\.0\.0\.1|One/);
  });
  test("follows no redirect", async () => {
    await using s = await start();
    await using to = new Receiver();
    await using elsewhere = new Receiver();
    await outgoing(s.ada, to);
    let left = 4;
    to.answer = () => (left-- > 0 ? new Response(null, { status: [301, 302, 307, 308][left]!, headers: { location: elsewhere.url } }) : new Response());
    await say(s.ada, "One");
    await until(() => to.got.length === 5);
    expect(elsewhere.got).toEqual([]);
  });
  test("one that hangs or is not there delays nothing else", async () => {
    await using s = await start();
    await using slow = new Receiver();
    await using good = new Receiver();
    const free = Promise.withResolvers<void>();
    slow.answer = async () => { await free.promise; return new Response(); };
    await outgoing(s.ada, slow);
    await s.ada.call("webhook.create", { kind: "outgoing", url: "http://127.0.0.1:1/" });
    await outgoing(s.ada, good);
    for (const text of ["One", "Two", "Three"]) await say(s.ada, text);
    await good.hears("Three");
    expect([good.texts, slow.texts]).toEqual([["One", "Two", "Three"], ["One"]]);
    free.resolve();
    await slow.hears("Three");
    expect(slow.texts).toEqual(["One", "Two", "Three"]);
  });
  test("goes on where it was after a restart", async () => {
    await using s = await start({ disk: true });
    await using to = new Receiver();
    const { id } = await outgoing(s.ada, to), restart = async () => { await s.server.restart(); s.server.app.webhooks.again = [2]; for (const who of [s.ada, s.ben]) who.headers.origin = s.server.url; };
    await say(s.ada, "One");
    await to.hears("One");
    await until(() => cursor(s, id) === newest(s));
    to.answer = () => new Response(null, { status: 503 });
    await say(s.ada, "Two");
    await say(s.ada, "Three");
    await to.hears("Two");
    to.answer = () => new Response();
    to.got.length = 0;
    await restart();
    await say(s.ada, "Four");
    await to.hears("Four");
    expect(to.texts.filter((text, i, all) => text !== all[i - 1])).toEqual(["Two", "Three", "Four"]); // "Two" may come twice: at least once

    // Older than the events that there are, and newer (a backup was put back): from the oldest there is.
    for (const [place, texts] of [[1, ["Three", "Four", "x1"]], [1_000_000, ["Three", "Four", "x1", "x1000000"]]] as const) {
      await until(() => cursor(s, id) === newest(s));
      s.server.app.store.write((tx) => { tx.run("DELETE FROM events WHERE seq < (SELECT seq FROM events WHERE json_extract(payload, '$.message.text') = 'Three')"); tx.run("UPDATE webhooks SET cursor_seq = ?", place); });
      to.got.length = 0;
      await restart();
      await say(s.ada, `x${place}`);
      await to.hears(`x${place}`);
      expect(to.texts).toEqual([...texts]);
    }
  });
  test("skips what happens while its maker is no admin", async () => {
    await using s = await start({ disk: true });
    await using to = new Receiver();
    const cleo = s.server.person("cleo", "admin"), { id } = await outgoing(cleo, to);
    await say(s.ada, "One");
    await to.hears("One");
    await until(() => cursor(s, id) === newest(s));
    for (const [away, back, text] of [
      [() => s.ada.call("user.set_role", { user: "cleo", role: "member" }), () => s.ada.call("user.set_role", { user: "cleo", role: "admin" }), "Two"],
      [() => s.ada.call("user.deactivate", { user: "cleo" }), () => s.ada.call("user.reactivate", { user: "cleo" }), "Three"],
    ] as const) {
      await away();
      await say(s.ada, `${text}, unseen`);
      await until(() => cursor(s, id) === newest(s)); // its place moves on
      await s.server.restart();
      s.ada.headers.origin = s.server.url;
      await back();
      await say(s.ada, text);
      await to.hears(text);
      await until(() => cursor(s, id) === newest(s));
    }
    expect(to.texts).toEqual(["One", "Two", "Three"]);
  });
  test("deleted, it stops at once, and its number leads nobody else astray", async () => {
    await using s = await start();
    await using old = new Receiver();
    await using next = new Receiver();
    const held = Promise.withResolvers<Response>();
    old.answer = async () => (await held.promise).clone();
    const { id } = await outgoing(s.ada, old);
    await say(s.ada, "One");
    await old.hears("One");
    await say(s.ada, "Two");
    expect(await s.ada.hears(() => s.ada.call("webhook.delete", { webhook_id: id }))).toEqual([]);
    expect((await outgoing(s.ada, next)).id).toBe(id); // SQLite gives the number again
    held.resolve(new Response());
    await say(s.ada, "Three");
    await next.hears("Three");
    await say(s.ada, "Four");
    await next.hears("Four");
    expect([old.texts, next.texts]).toEqual([["One"], ["Three", "Four"]]);
    // Also while it waits to try again.
    next.answer = () => new Response(null, { status: 500 });
    s.server.app.webhooks.again = [60_000];
    await say(s.ada, "Five");
    await until(() => s.server.logged.length === 1);
    await s.ada.call("webhook.delete", { webhook_id: id });
    await outgoing(s.ada, old);
    await say(s.ada, "Six");
    await old.hears("Six");
    expect(next.texts).toEqual(["Three", "Four", "Five"]);
  });
  test("goes on after a moment in which the database could not be written", async () => {
    await using s = await start();
    await using to = new Receiver();
    await outgoing(s.ada, to);
    const { store } = s.server.app, write = store.write.bind(store);
    let full = false;
    store.write = (f) => { if (full) { full = false; throw Object.assign(new Error("disk full"), { code: "SQLITE_FULL" }); } return write(f); };
    to.answer = () => { full = to.got.length === 1; return new Response(); };
    await say(s.ada, "One");
    await until(() => to.got.length === 2);
    await say(s.ada, "Two");
    await to.hears("Two");
    expect(to.texts).toEqual(["One", "One", "Two"]);
  });
});
