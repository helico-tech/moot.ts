/** Who asks too often has to wait: contract.md, section 6, "Rate and size limits". */
import { afterEach, beforeEach, expect, jest, spyOn, test } from "bun:test";
import type { Input, Op } from "../src/api/ops";
import type { App } from "../src/server/app";
import { addressOf } from "../src/server/auth";
import { Client, PASSWORD, TestServer } from "./server";

/** The buckets fill up in real time. Here it stands still until a test moves it. */
let time = 0;
beforeEach(() => { time = 1_000_000; spyOn(performance, "now").mockImplementation(() => time); });
afterEach(() => { jest.restoreAllMocks(); });
const seconds = (n: number) => { time += n * 1000; };

const start = () => TestServer.start({ limits: true });
/** The same one, through a proxy on this machine that says they come from there. */
const from = (who: Client, address: string) => new Client(who.server, who.id, who.handle, { ...who.headers, "x-forwarded-for": address });
/** What an answer says of the limits: nothing, or how long to wait. */
async function wait(answer: Response) {
  const body = (await answer.json().catch(() => ({}))) as { error?: { code: string; message: string; field: null; retry_after: number } };
  if (answer.status !== 429) { expect(answer.headers.get("retry-after")).toBeNull(); return undefined; }
  expect(body.error).toMatchObject({ code: "rate_limited", field: null });
  expect(answer.headers.get("retry-after")).toBe(String(body.error!.retry_after));
  return { after: body.error!.retry_after, message: body.error!.message };
}
/** Asks until it has to wait: how often it did not. */
async function count(ask: () => Promise<Response>, most = 1000) {
  for (let n = 0; n < most; n++) { const said = await wait(await ask()); if (said) return { n, ...said }; }
  throw new Error("it is never refused");
}
const calls = (who: Client, op: Op, input: unknown = {}) => count(() => who.raw(op, input));
const SECOND = "Too many tries. Wait 1 second and try again.", MINUTE = "Too many tries. Wait 1 minute and try again.";
const guess = (handle: string) => ({ handle, password: "a wrong one" });

test("passwords: 10 for a handle from one address, then one a minute", async () => {
  await using server = await start();
  const ada = server.person("ada"), attacker = from(server.nobody(), "203.0.113.9"), home = from(server.nobody(), "198.51.100.1"), right = { handle: "ada", password: PASSWORD };
  expect(await calls(attacker, "auth.login", guess(" @Ada"))).toEqual({ n: 10, after: 60, message: MINUTE });
  // The right one does not get in from there now, which would tell that it is the right one. She does, from where she is.
  expect((await attacker.raw("auth.login", right)).status).toBe(429);
  await home.signIn("auth.login", right);
  // The same bucket as for changing it. That is hers by the handle that she has now.
  await from(ada, "203.0.113.9").call("client.boot");
  expect((await from(ada, "203.0.113.9").raw("auth.change_password", { current: PASSWORD, new: "x" })).status).toBe(429);

  // How long, in words that nobody has to count.
  for (const [passed, after, words] of [[1, 59, "1 minute"], [8, 51, "1 minute"], [1, 50, "50 seconds"], [9, 41, "50 seconds"], [1, 40, "40 seconds"], [29, 11, "20 seconds"], [1, 10, "10 seconds"], [7.5, 3, "3 seconds"], [1.5, 1, "1 second"], [0.999, 1, "1 second"]] as const) {
    seconds(passed);
    expect(await wait(await attacker.raw("auth.login", guess("ada")))).toEqual({ after, message: `Too many tries. Wait ${words} and try again.` });
  }
  seconds(0.001);
  expect(await calls(attacker, "auth.login", guess("ada"))).toMatchObject({ n: 1, after: 60 });
  // However long it takes, it is never more than 10.
  seconds(86_400);
  expect((await calls(attacker, "auth.login", guess("ada"))).n).toBe(10);
});

test("passwords: 30 from one address, for all handles, then three a minute", async () => {
  await using server = await start();
  server.person("ada");
  const attacker = from(server.nobody(), "203.0.113.9");
  for (let i = 0; i < 100; i++) await attacker.raw("auth.login", guess("ada")); // a refused try takes nothing
  expect((await calls(attacker, "auth.login", guess("ben"))).n).toBe(10);
  // Those that nobody can have are one: whatever is typed there.
  let i = 0;
  expect((await count(() => attacker.raw("auth.login", guess(`no handle ${i++}`)))).n).toBe(10);
  expect(await calls(attacker, "auth.login", guess("cem"))).toEqual({ n: 0, after: 20, message: "Too many tries. Wait 20 seconds and try again." });
  seconds(20);
  expect((await calls(attacker, "auth.login", guess("cem"))).n).toBe(1);
  expect((await attacker.raw("server.info")).status).toBe(200); // the rest goes on
});

test("changing a password counts per address and handle too", async () => {
  await using server = await start();
  const ada = server.person("ada");
  expect(await calls(ada, "auth.change_password", { current: "a wrong one", new: "another one!" })).toEqual({ n: 10, after: 60, message: MINUTE });
  expect((await server.nobody().raw("auth.login", { handle: "ada", password: PASSWORD })).status).toBe(429);
  expect((await from(ada, "198.51.100.1").raw("auth.change_password", { current: PASSWORD, new: "another one!" })).status).toBe(200);
});

test("the links have one bucket of 120 for an address, and one more each second", async () => {
  await using server = await start();
  const ada = server.person("ada"), guesser = from(server.nobody(), "203.0.113.9"), token = "nothing";
  const all: [Op, object][] = [["invite.show", { token }], ["invite.accept", { token, handle: "ben", name: "Ben", password: PASSWORD }], ["auth.reset_password", { token, password: PASSWORD }],
    ["setup.complete", { token, handle: "ben", name: "Ben", workspace_name: "x", password: PASSWORD }]];
  let i = 0;
  expect(await count(() => { const [op, input] = all[i++ % 4]!; return guesser.raw(op, input); })).toEqual({ n: 120, after: 1, message: SECOND });
  // Signing in does not help, and nothing else is held up.
  for (const [op, input] of all) expect((await from(ada, "203.0.113.9").raw(op, input)).status).toBe(429);
  await from(ada, "203.0.113.9").call("client.boot");
  expect((await from(server.nobody(), "198.51.100.1").raw("invite.show", { token })).status).toBe(404);
  seconds(1);
  expect((await calls(guesser, "invite.show", { token })).n).toBe(1);
});

const tool = (who: Client, name: string, args: object = {}) => who.fetch("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
const toolCode = async (answer: Response) => (JSON.stringify(await answer.json()).includes("rate_limited") ? "rate_limited" : "ok");

test("messages: 30 for a person, from everywhere, and one more each second", async () => {
  await using server = await start();
  const ada = server.person("ada"), ben = server.person("ben"), token = server.token(ada, ada), hello = { channel: "general", text: "Hello" };
  const { browser: other } = await server.nobody().signIn("auth.login", { handle: "ada", password: PASSWORD });
  let i = 0;
  expect(await count(() => [ada, other, token][i++ % 3]!.raw("message.send", hello))).toEqual({ n: 30, after: 1, message: SECOND });
  for (const one of [ada, other, token]) expect((await one.raw("message.send", hello)).status).toBe(429);
  expect(await toolCode(await tool(token, "message_send", hello))).toBe("rate_limited");
  await ada.call("message.list", { channel: "general" });
  await ben.call("message.send", hello);
  seconds(2);
  expect((await calls(token, "message.send", hello)).n).toBe(2);
});

test("searches 20 and two a second, uploads 60 and one a second, both for a person", async () => {
  await using server = await start();
  const ada = server.person("ada"), token = server.token(ada, ada), ben = server.person("ben"), query = { query: "rack" };
  expect(await calls(ada, "search.messages", query)).toEqual({ n: 20, after: 1, message: SECOND });
  expect((await token.raw("search.messages", query)).status).toBe(429);
  seconds(1);
  expect((await calls(token, "search.messages", query)).n).toBe(2);
  await ben.call("search.messages", query as Input<"search.messages">);

  expect(await count(() => ada.upload("a.txt", "a"))).toEqual({ n: 60, after: 1, message: SECOND });
  expect((await token.upload("a.txt", "a")).status).toBe(429);
  expect((await ben.upload("a.txt", "a")).status).toBe(200);
  seconds(1);
  expect((await count(() => ada.upload("a.txt", "a"))).n).toBe(1);
  await ada.call("client.boot");
});

test("a webhook may post 30, and one more each second", async () => {
  await using server = await start();
  const ada = server.person("ada"), hook = async () => (await ada.call("webhook.create", { kind: "incoming", name: "Deploys", channel: "general" })).url!;
  const one = await hook(), two = await hook(), post = (url: string) => fetch(url, { method: "POST", body: JSON.stringify({ text: "Build 212 passed" }) });
  expect(await count(() => post(one))).toEqual({ n: 30, after: 1, message: SECOND });
  expect((await post(two)).status).toBe(200);
  await ada.call("message.send", { channel: "general", text: "Hello" });
  seconds(1);
  expect((await count(() => post(one))).n).toBe(1);
});

test("everything else: 300 for a session, a token or an address, and 20 a second", async () => {
  await using server = await start();
  const ada = server.person("ada"), token = server.token(ada, ada), nobody = server.nobody(), { browser: other } = await nobody.signIn("auth.login", { handle: "ada", password: PASSWORD });
  let i = 0;
  // One bucket for all of them, whether it goes well or not.
  const some: [Op, object][] = [["client.boot", {}], ["server.info", {}], ["user.show", { user: "nobody" }], ["user.show", {}]];
  expect(await count(() => { const [op, input] = some[i++ % 4]!; return ada.raw(op, input); })).toEqual({ n: 300, after: 1, message: SECOND });
  for (const one of [other, token, nobody]) await one.call("server.info");
  // A token has one bucket for HTTP and MCP.
  expect((await calls(token, "server.info")).n).toBe(299);
  expect(await toolCode(await tool(token, "server_info"))).toBe("rate_limited");
  seconds(0.05);
  expect(await toolCode(await tool(token, "server_info"))).toBe("ok");
  expect((await calls(nobody, "server.info")).n).toBe(300); // that was a moment ago: it is full again
  await from(nobody, "198.51.100.1").call("server.info");
  seconds(1);
  expect((await calls(ada, "client.boot")).n).toBe(21);
});

test("first who asks, then how often, then the role and the input", async () => {
  await using server = await start();
  server.person("ada");
  const ben = server.person("ben"), nobody = server.nobody();
  for (let i = 0; i < 310; i++) expect((await nobody.raw("client.boot")).status).toBe(401);
  await nobody.call("server.info"); // that cost nothing
  expect((await ben.raw("workspace.update", {})).status).toBe(403);
  expect((await calls(ben, "workspace.update")).n).toBe(299);
  expect((await ben.raw("auth.login", "not an object")).status).toBe(400); // another bucket
});

test("whose address counts", async () => {
  const url = "https://chat.example.com";
  for (const [ours, peer, said, address] of [
    [undefined, "203.0.113.9", undefined, "203.0.113.9"], [undefined, "203.0.113.9", "198.51.100.1", "203.0.113.9"], [url, "203.0.113.9", "198.51.100.1", "203.0.113.9"],
    // A proxy on this machine: the last one is what it added.
    [undefined, "127.0.0.1", undefined, "127.0.0.1"], [undefined, "127.0.0.1", "198.51.100.1", "198.51.100.1"], [undefined, "::1", "198.51.100.1", "198.51.100.1"],
    [undefined, "::ffff:127.0.0.1", "198.51.100.1", "198.51.100.1"], [undefined, "127.0.0.1", "10.9.9.9, 198.51.100.1", "198.51.100.1"], [undefined, "127.0.0.1", "10.9.9.9 ,198.51.100.1 ", "198.51.100.1"],
    [undefined, "127.0.0.1", "198.51.100.1, nonsense", "127.0.0.1"], [undefined, "127.0.0.1", "", "127.0.0.1"], [undefined, "127.0.0.1", "::ffff:198.51.100.1", "198.51.100.1"],
    // One beside it, such as Caddy in Docker: only when somebody set up HTTPS.
    [undefined, "172.18.0.2", "198.51.100.1", "172.18.0.2"], ["http://chat.example.com", "172.18.0.2", "198.51.100.1", "172.18.0.2"], [url, "172.18.0.2", "198.51.100.1", "198.51.100.1"],
    [url, "10.0.0.2", "198.51.100.1", "198.51.100.1"], [url, "192.168.1.2", "198.51.100.1", "198.51.100.1"], [url, "172.32.0.2", "198.51.100.1", "172.32.0.2"],
    [url, "::ffff:172.18.0.2", "198.51.100.1", "198.51.100.1"], [url, "fd00::2", "198.51.100.1", "198.51.100.1"], [url, "172.18.0.2", undefined, "172.18.0.2"],
    // One person has as many as they like of these.
    [undefined, "2001:db8:1:2:3:4:5:6", undefined, "2001:db8:1:2"], [undefined, "127.0.0.1", "2001:DB8:1:2:ffff::1", "2001:db8:1:2"], [undefined, "2001:0db8:0001:0002::9", undefined, "2001:db8:1:2"],
    [undefined, "2001:db8::1", undefined, "2001:db8:0:0"], [undefined, "2001:db8:1:3::1", undefined, "2001:db8:1:3"],
  ] as const) {
    const headers = new Headers(said === undefined ? {} : { "x-forwarded-for": said });
    expect([ours, peer, said, addressOf({ url: ours } as App, headers, peer)]).toEqual([ours, peer, said, address]);
  }
  // A made-up address in front of the real one does not help, and neither does another one of the same /64.
  await using server = await start();
  server.person("ada");
  let i = 0;
  const as = (address: string) => from(server.nobody(), address).raw("auth.login", guess("ada"));
  expect((await count(() => as(`198.51.100.${i++}, 203.0.113.9`))).n).toBe(10);
  expect((await count(() => as(`2001:db8:1:2::${(i++).toString(16)}`))).n).toBe(10);
  expect((await as("2001:db8:1:3::1")).status).toBe(401);
});

test("20 streams for a person, from everywhere", async () => {
  await using server = await start();
  const ada = server.person("ada"), token = server.token(ada, ada), ben = server.person("ben");
  const open = Array.from({ length: 20 }, (_, i) => (i % 2 ? ada : token).listen());
  await Promise.all(open.map((one) => one.ready()));
  expect(await ada.listen().closed.promise).toEqual({ code: 4429, reason: "too many streams" });
  await ben.listen().ready();
  open[0]!.close();
  await open[0]!.closed.promise;
  await ada.listen().ready();
});
