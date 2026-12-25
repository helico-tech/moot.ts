/** Web Push: who gets one, what it says, and that only their browser can read it. contract.md, sections 4 and 6; RFC 8291, 8188 and 8292. */
import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from "node:crypto";
import { encrypt, isPushService } from "../src/server/push";
import { KEYS } from "./samples";
import { type Client, type Failed, NOW, PASSWORD, TestServer } from "./server";

const no = (status: number, code: Failed["code"], message: string, field: string | null = null) => ({ status, code, message, field, retry_after: null });
const bytes = (text: string) => Buffer.from(text, "base64url");

/** A browser: the only one with the private key. */
class Browser {
  readonly #pair = createECDH("prime256v1");
  readonly #auth = crypto.getRandomValues(new Uint8Array(16));
  readonly p256dh: string;
  readonly auth = Buffer.from(this.#auth).toString("base64url");
  constructor() { this.p256dh = this.#pair.generateKeys("base64url"); }
  /** RFC 8291, section 3, from the side of the receiver. */
  read(body: Uint8Array) {
    const all = Buffer.from(body), salt = all.subarray(0, 16), size = all.readUInt32BE(16), sender = all.subarray(21, 21 + all[20]!), sealed = all.subarray(21 + all[20]!);
    expect([size, all[20]]).toEqual([4096, 65]);
    expect(sealed.length).toBeLessThanOrEqual(size); // one record
    const derive = (key: Uint8Array, salt: Uint8Array, info: Buffer, length: number) => new Uint8Array(hkdfSync("sha256", key, salt, info, length));
    const key = derive(this.#pair.computeSecret(sender), this.#auth, Buffer.concat([Buffer.from("WebPush: info\0"), this.#pair.getPublicKey(), sender]), 32);
    const open = createDecipheriv("aes-128-gcm", derive(key, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), derive(key, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    open.setAuthTag(sealed.subarray(-16));
    const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
    expect(plain.at(-1)).toBe(2); // the last record, without padding
    return plain.subarray(0, -1).toString();
  }
}

type Sent = { endpoint: string; init: RequestInit & { headers: Record<string, string> } };
let sent: Sent[] = [], answer: (endpoint: string) => Response | Promise<Response>;
/** No test may ever reach a push service. */
beforeEach(() => {
  const real = globalThis.fetch;
  sent = [];
  answer = () => new Response(null, { status: 201 });
  spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL | Request, init?: RequestInit) => {
    const endpoint = String(url instanceof Request ? url.url : url);
    if (new URL(endpoint).hostname === "127.0.0.1") return real(url as string, init);
    sent.push({ endpoint, init: init as Sent["init"] });
    return answer(endpoint);
  }) as typeof fetch);
});
afterEach(() => { jest.restoreAllMocks(); });

const endpointOf = (who: Client | string) => `https://fcm.googleapis.com/fcm/send/${typeof who === "string" ? who : who.handle}`;
async function subscribe(who: Client, endpoint = endpointOf(who)) { const browser = new Browser(); await who.call("push.subscribe", { endpoint, p256dh: browser.p256dh, auth: browser.auth }); return browser; }
/** Runs `act`, and says who got a push of it. They are on their way before it has answered. */
async function pushed(act: () => Promise<unknown>) { const from = sent.length; await act(); return sent.slice(from).map(({ endpoint }) => endpoint.split("/").at(-1)!).sort(); }
/** Everyone has a browser that wants pushes. */
async function team(...handles: string[]) {
  const server = await TestServer.start(), all = handles.map((handle) => server.person(handle));
  for (const one of all) await subscribe(one);
  return { server, all: all as [Client, Client, Client, Client] };
}

test("the example of RFC 8291, section 5", () => {
  const body = encrypt("When I grow up, I want to be a watermelon", KEYS, { salt: bytes("DGv6ra1nlYgDCS1FRnbzlw"), key: bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw") });
  expect(body.toString("base64url")).toBe(
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("only the browser that subscribed can read it", () => {
  const browser = new Browser(), other = new Browser();
  for (const text of ["", "Hi 🎉", "é".repeat(1900)]) expect(browser.read(encrypt(text, browser))).toBe(text);
  const [one, two] = [encrypt("Hi", browser), encrypt("Hi", browser)];
  expect(one.subarray(0, 86)).not.toEqual(two.subarray(0, 86)); // salt and key are new each time
  expect(() => other.read(one)).toThrow();
});

test("a push says who wrote what and where, signed for its service", async () => {
  await using server = await TestServer.start({ url: "https://chat.example.com" });
  const ada = server.person("ada"), ben = server.person("ben"), now = Date.now() / 1000;
  const browser = await subscribe(ben, "https://updates.push.services.mozilla.com/wpush/v2/a-made-up-one"), { key } = await ben.call("push.key");
  await ada.call("message.send", { channel: "general", text: "Hi @ben" });
  expect(sent).toHaveLength(1);
  const [{ endpoint, init }] = sent as [Sent];
  expect(endpoint).toBe("https://updates.push.services.mozilla.com/wpush/v2/a-made-up-one");
  expect(init).toMatchObject({ method: "POST", redirect: "manual", signal: expect.any(AbortSignal), headers: { ttl: "43200", urgency: "high", "content-encoding": "aes128gcm" } });
  expect(JSON.parse(browser.read(init.body as Uint8Array))).toEqual({ title: "Ada in #general", body: "Hi @ben", tag: "message-1", url: "/c/1?m=1" });

  // VAPID: RFC 8292.
  const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(init.headers.authorization!)!, [head, claims, signature] = token!.split(".") as [string, string, string];
  expect(k).toBe(key);
  const point = bytes(key), jwk = { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") };
  expect([point.length, point[0]]).toEqual([65, 4]);
  expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, bytes(signature))).toBe(true);
  expect(JSON.parse(bytes(head).toString())).toEqual({ typ: "JWT", alg: "ES256" });
  const { aud, exp, sub } = JSON.parse(bytes(claims).toString());
  expect([aud, sub]).toEqual(["https://updates.push.services.mozilla.com", "https://chat.example.com"]);
  const left = exp - now;
  expect(left > 0 && left <= 86_400).toBe(true); // more than a day is refused
});

test("the words of a push", async () => {
  const { server, all: [ada, ben] } = await team("ada", "ben");
  await using _ = server;
  const browser = await subscribe(ben);
  await ben.call("user.update", { notify: "all" });
  await ada.call("user.update", { name: "Ada Vos" });
  const claims = () => JSON.parse(bytes(sent.at(-1)!.init.headers.authorization!.split(".")[1]!).toString()), last = () => JSON.parse(browser.read(sent.at(-1)!.init.body as Uint8Array));
  const bodyOf = async (text: string) => { await ada.call("message.send", { channel: "general", text }); return last().body; };
  for (const [text, body] of [
    ["One\n\n  two\tthree", "One two three"], ["See [the plan](https://x.nl/a_b) now", "See the plan now"], ["# Title\n> said `x` **loud** ~~not~~", "Title said x loud not"], ["a # b > c_d", "a # b > c_d"],
    ["é".repeat(140), "é".repeat(140)], ["🎉".repeat(141), `${"🎉".repeat(139)}…`],
  ]) expect(await bodyOf(text!)).toBe(body!);
  expect(claims()).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "https://moot.helico.app" }); // when the server does not know its own address
  // Only files.
  const { id } = (await (await ada.upload("plan.pdf", "%PDF-")).json()) as { id: number };
  await ada.call("message.send", { channel: "general", files: [id] });
  expect(last().body).toBe("Sent plan.pdf");
  // A reply leads to its thread, and a direct message has no channel.
  const root = await ben.call("message.send", { channel: "general", text: "Root" }), reply = await ada.call("message.send", { channel: "general", text: "Reply", thread: root.id });
  expect(last()).toEqual({ title: "Ada Vos in #general", body: "Reply", tag: `message-${reply.id}`, url: `/c/1/t/${root.id}?m=${reply.id}` });
  const dm = await ada.call("dm.open", { users: ["ben"] }), said = await ada.call("message.send", { channel: dm.id, text: "Psst" });
  expect(last()).toEqual({ title: "Ada Vos", body: "Psst", tag: `message-${said.id}`, url: `/c/${dm.id}?m=${said.id}` });
  // The longest that there can be fits.
  await ada.call("user.update", { name: "🎉".repeat(80) });
  await ada.call("channel.create", { name: "é".repeat(80) });
  await ada.call("channel.add_member", { channel: "é".repeat(80), user: "ben" });
  await ada.call("message.send", { channel: "é".repeat(80), text: "🎉".repeat(200) });
  expect(last().title).toBe(`${"🎉".repeat(80)} in #${"é".repeat(80)}`);
  expect((sent.at(-1)!.init.body as Uint8Array).length).toBeLessThanOrEqual(4096);
});

test("who is notified: the table of the contract", async () => {
  const { server, all: [ada, all, some, none] } = await team("ada", "wants-all", "some", "none");
  await using _ = server;
  await all.call("user.update", { notify: "all" });
  await none.call("user.update", { notify: "none" });
  const send = (text: string, more: object = {}, who = ada) => () => who.call("message.send", { channel: "general", text, ...more });
  expect(await pushed(send("Hello"))).toEqual(["wants-all"]);
  expect(await pushed(send("Hello @wants-all @some @none @ada"))).toEqual(["some", "wants-all"]);
  expect(await pushed(send("Hello @channel"))).toEqual(["some", "wants-all"]);
  expect(await pushed(send("Hello `@some`"))).toEqual(["wants-all"]);
  // In a thread: who is in it, and who is named. Not whoever wants all of a channel.
  const root = await some.call("message.send", { channel: "general", text: "Root" }), thread = { thread: root.id };
  expect(await pushed(send("Reply", thread))).toEqual(["some"]);
  expect(await pushed(send("Reply", thread, some))).toEqual(["ada"]);
  expect(await pushed(send("Reply @wants-all @none", thread))).toEqual(["some", "wants-all"]);
  expect(await pushed(send("Reply", thread))).toEqual(["some", "wants-all"]); // named before, so in it now
  // A direct message is for everyone in it.
  const { id } = await ada.call("dm.open", { users: ["wants-all", "some", "none"] });
  expect(await pushed(() => ada.call("message.send", { channel: id, text: "Psst" }))).toEqual(["some", "wants-all"]);
  // The level of a channel comes before one's own.
  await some.call("channel.set_notify", { channel: "general", notify: "all" });
  await none.call("channel.set_notify", { channel: "general", notify: "mentions" });
  await all.call("channel.set_notify", { channel: "general", notify: "none" });
  expect(await pushed(send("Hello @none"))).toEqual(["none", "some"]);
  expect(await pushed(send("Hello @wants-all"))).toEqual(["some"]);
  await all.call("channel.set_notify", { channel: "general" });
  expect(await pushed(send("Hello"))).toEqual(["some", "wants-all"]);
});

test("nothing for whoever is not in it, is gone, or is a bot, and nothing but a new message", async () => {
  const { server, all: [ada, ben, cem, dan] } = await team("ada", "ben", "cem", "dan");
  await using _ = server;
  server.bot("robot", ada);
  await ada.call("channel.add_member", { channel: "general", user: "robot" });
  const { id: plans } = await ada.call("channel.create", { name: "plans", kind: "private" });
  await ada.call("channel.add_member", { channel: plans, user: "ben" });
  expect(await pushed(() => ada.call("message.send", { channel: plans, text: "@channel @cem @ben" }))).toEqual(["ben"]);
  await ada.call("user.deactivate", { user: "dan" });
  expect(await pushed(() => ada.call("message.send", { channel: "general", text: "@dan @robot @cem" }))).toEqual(["cem"]);
  expect(dan.id).toBe(4);
  const input = { channel: "general", text: "@ben", nonce: "one" }, first = await ada.call("message.send", input);
  expect(await pushed(async () => {
    await ada.call("message.send", input); // the same again
    await ada.call("message.edit", { message_id: first.id, text: "@ben @cem" });
    await cem.call("message.react", { message_id: first.id, emoji: "🎉" });
    await ada.call("message.delete", { message_id: first.id });
    await ben.call("channel.create", { name: "more" });
    await ben.call("channel.add_member", { channel: "more", user: "cem" });
  })).toEqual([]);
  // What a webhook posts counts as any message.
  const { url } = await ada.call("webhook.create", { kind: "incoming", name: "Deploys", channel: "general" });
  expect(await pushed(() => fetch(url!, { method: "POST", body: JSON.stringify({ text: "@ben look" }) }))).toEqual(["ben"]);
});

test("nothing for whoever was there in the last 2 minutes", async () => {
  const real = performance.now.bind(performance);
  let more = 0;
  spyOn(performance, "now").mockImplementation(() => real() + more);
  const { server, all: [ada, ben] } = await team("ada", "ben");
  await using _ = server;
  const send = () => pushed(() => ada.call("message.send", { channel: "general", text: "@ben" }));
  expect(await send()).toEqual(["ben"]);
  await ben.call("presence.set", { state: "active" }); // also without a stream
  expect(await send()).toEqual([]);
  more += 119_000;
  expect(await send()).toEqual([]);
  more += 1000;
  expect(await send()).toEqual(["ben"]);
  await ben.call("presence.set", { state: "active" });
  await ben.call("presence.set", { state: "away" });
  expect(await send()).toEqual(["ben"]);
  // A stream alone is not a person.
  await ben.listen().ready();
  expect(await send()).toEqual(["ben"]);
});

test("a subscription that has ended is removed, and any other failure is only logged", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), kept = () => server.sql("SELECT endpoint FROM push_subscriptions ORDER BY id").map(({ endpoint }) => endpoint.split("/").at(-1));
  for (const name of ["404", "410", "201", "429", "500", "301", "broken"]) await subscribe(ben, endpointOf(name));
  answer = (endpoint) => { const status = Number(endpoint.split("/").at(-1)); if (!status) throw new DOMException("It took too long.", "TimeoutError"); return new Response(null, { status }); };
  const send = () => pushed(() => ada.call("message.send", { channel: "general", text: "@ben" }));
  expect(await send()).toEqual(["201", "301", "404", "410", "429", "500", "broken"]); // to each browser
  expect(kept()).toEqual(["201", "429", "500", "301", "broken"]);
  expect(server.logged.sort()).toEqual(["A push was not sent to fcm.googleapis.com: TimeoutError", ...["301", "429", "500"].map((status) => `A push was not taken: fcm.googleapis.com answered ${status}`)]);
  expect(await send()).toEqual(["201", "301", "429", "500", "broken"]); // and tried once each time
  // Nobody waits for a service that does not answer.
  const patience = spyOn(AbortSignal, "timeout");
  answer = () => new Promise(() => {});
  expect(await send()).toHaveLength(5);
  expect(patience.mock.calls).toEqual(Array(5).fill([10_000]));
});

test("the server posts to push services only", async () => {
  await using server = await TestServer.start();
  const ben = server.person("ben"), { p256dh, auth } = new Browser();
  const good = ["https://fcm.googleapis.com/fcm/send/x", "https://fcm.googleapis.com:443/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/x", "https://api.push.apple.com/3/x", "https://db5p.notify.windows.com/w/?token=x"];
  const bad = ["", "nothing", "/x", "http://fcm.googleapis.com/x", "ftp://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://x.fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x", "https://evil.com/fcm.googleapis.com",
    "https://evil.com#.push.apple.com", "https://push.apple.com/x", "https://xpush.apple.com/x", "https://notify.windows.com/x", "https://push.services.mozilla.com/x", "https://me@fcm.googleapis.com/x", "https://fcm.googleapis.com@evil.com/x",
    "https://127.0.0.1/x", "https://localhost/x", "https://evil.com\\.push.apple.com/x", `https://fcm.googleapis.com/${"x".repeat(2000)}`];
  for (const endpoint of good) { expect([endpoint, isPushService(endpoint)]).toEqual([endpoint, true]); expect(await ben.call("push.subscribe", { endpoint, p256dh, auth })).toEqual({}); }
  for (const endpoint of bad) expect([endpoint, await ben.fails("push.subscribe", { endpoint, p256dh, auth })]).toEqual([endpoint, no(400, "invalid", "That is not a push service that moot knows.", "endpoint")]);
  // Keys that no push could be encrypted for.
  const off = bytes(p256dh);
  off[64]! ^= 1;
  for (const wrong of [{ p256dh: "", auth }, { p256dh: "nothing", auth }, { p256dh: off.toString("base64url"), auth }, { p256dh, auth: "" }, { p256dh, auth: auth.slice(2) }])
    expect(await ben.fails("push.subscribe", { endpoint: good[0], ...wrong })).toMatchObject({ status: 400, code: "invalid", field: "p256dh" });
  expect((await ben.fails("push.subscribe", { endpoint: good[0], p256dh })).code).toBe("invalid");
  expect(server.sql("SELECT endpoint FROM push_subscriptions ORDER BY id").map(({ endpoint }) => endpoint)).toEqual(good);
});

test("push.subscribe is for a browser, and push.unsubscribe for one's own", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), token = server.token(ben, ben), bot = server.bot("bot", ada), nobody = server.nobody(), { p256dh, auth } = new Browser(), input = { endpoint: endpointOf("x"), p256dh, auth };
  const rows = () => server.sql("SELECT user_id, session_id, endpoint FROM push_subscriptions ORDER BY id"), row = (who: Client, endpoint = input.endpoint) => ({ user_id: who.id, session_id: server.sql("SELECT id FROM sessions WHERE user_id = ?", who.id)[0]!.id, endpoint });
  for (const one of [token, bot]) expect(await one.fails("push.subscribe", input)).toEqual(no(403, "forbidden", "Sign in with a browser to do this."));
  for (const op of ["push.key", "push.subscribe", "push.unsubscribe"] as const) expect(await nobody.fails(op, op === "push.key" ? {} : input)).toEqual(no(401, "unauthorized", "Sign in to go on."));
  const { key } = await bot.call("push.key");
  for (const one of [ada, token]) expect(await one.call("push.key")).toEqual({ key });

  expect(await server.told(async () => {
    for (let i = 0; i < 2; i++) await ben.call("push.subscribe", input);
    expect(rows()).toEqual([row(ben)]);
    // The next person in this browser: it is theirs now.
    await ada.call("push.subscribe", input);
    expect(rows()).toEqual([row(ada)]);
    for (const one of [ben, bot]) expect(await one.call("push.unsubscribe", { endpoint: input.endpoint })).toEqual({}); // not theirs: nothing changes
    expect(rows()).toEqual([row(ada)]);
    for (let i = 0; i < 2; i++) expect(await server.token(ada, ada).call("push.unsubscribe", { endpoint: input.endpoint })).toEqual({});
    expect(rows()).toEqual([]);
  }, ada, ben)).toEqual([[], []]);

  // 20 for one person: then the oldest goes. One that has just moved to them is the newest.
  await ada.call("push.subscribe", input);
  for (let i = 0; i < 20; i++) await ben.call("push.subscribe", { ...input, endpoint: endpointOf(`${i}`) });
  expect(rows()).toHaveLength(21);
  await ben.call("push.subscribe", input);
  expect(rows()).toEqual([...Array.from({ length: 19 }, (_, i) => row(ben, endpointOf(`${i + 1}`))), row(ben)]);
});

test("a session that has ended gets no push", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), ben = server.person("ben"), { browser: phone } = await server.nobody().signIn("auth.login", { handle: "ben", password: PASSWORD });
  for (const [who, name] of [[ben, "desk"], [phone, "phone"]] as const) await subscribe(who, endpointOf(name));
  const send = () => pushed(() => ada.call("message.send", { channel: "general", text: "@ben" }));
  expect(await send()).toEqual(["desk", "phone"]);
  await ben.call("auth.change_password", { current: PASSWORD, new: "another one!" });
  expect(await send()).toEqual(["desk"]);
  await ben.call("auth.logout");
  expect(await send()).toEqual([]);
});

test("the key of the server stays, so that its subscriptions go on working", async () => {
  await using server = await TestServer.start({ disk: true });
  const ada = server.person("ada"), { key } = await ada.call("push.key"), [{ push_key }] = server.sql("SELECT push_key FROM workspace") as [{ push_key: Uint8Array }];
  expect(push_key).toHaveLength(32);
  await server.restart();
  ada.headers.origin = server.url;
  expect(await ada.call("push.key")).toEqual({ key });
  await using other = await TestServer.start();
  expect((await other.person("ada").call("push.key")).key).not.toBe(key);
  expect(server.clock.now()).toBe(NOW);
});

test("a demo sends nothing", async () => {
  await using server = await TestServer.start({ demo: true });
  const ada = server.person("ada"), ben = server.person("ben");
  await subscribe(ben);
  expect(await pushed(() => ada.call("message.send", { channel: "general", text: "@ben" }))).toEqual([]);
});
