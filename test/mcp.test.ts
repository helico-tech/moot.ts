/** `/mcp`, as an agent's client sees it: testing.md, section 2.8. */
import { expect, test } from "bun:test";
import { opIds, OPS } from "../src/api/ops";
import { INSTRUCTIONS } from "../src/server/mcp";
import { version } from "../src/version";
import { type Client, TestServer } from "./server";

type Answer = { status: number; headers: Headers; body: { jsonrpc: string; id: unknown; result?: any; error?: { code: number; message: string } } | undefined };
async function post(one: Client, body: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const answer = await one.fetch("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) }), text = await answer.text();
  return { status: answer.status, headers: answer.headers, body: text ? (JSON.parse(text) as Answer["body"]) : undefined };
}
const ask = (one: Client, method: string, params?: unknown, headers?: Record<string, string>) => post(one, { jsonrpc: "2.0", id: 7, method, ...(params === undefined ? {} : { params }) }, headers);
const call = async (one: Client, name: string, args?: unknown) => (await ask(one, "tools/call", { name, ...(args === undefined ? {} : { arguments: args }) })).body!;
const NEWEST = { "mcp-protocol-version": "2026-07-28" };

test("no token or a wrong one is a 401, and a cookie counts for nothing", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), nobody = server.nobody(), cookie = ada.headers.cookie!.split("=")[1]!, gone = server.token(ada, ada);
  await ada.call("token.revoke", { token_id: 1 });
  for (const headers of [{}, { authorization: "Bearer moot_not-a-real-token" }, { authorization: `Bearer ${cookie}` }, { authorization: "Bearer " }, ada.headers, gone.headers]) {
    for (const method of ["POST", "GET", "DELETE"]) {
      const answer = await nobody.fetch("/mcp", { method, headers, ...(method === "POST" ? { body: "{}" } : {}) });
      expect([headers, answer.status, answer.headers.get("www-authenticate"), await answer.json()]).toEqual([headers, 401, "Bearer", { error: { code: "unauthorized", message: "Sign in to go on.", field: null, retry_after: null } }]);
    }
  }
  // Beside a token it is not looked at, wherever the request comes from.
  const robot = server.bot("robot", ada), answer = await ask(robot, "tools/call", { name: "client_boot" }, { cookie: ada.headers.cookie!, origin: "http://attacker.example" });
  expect(answer.body!.result.structuredContent.me.user.handle).toBe("robot");
  expect(answer.headers.get("set-cookie")).toBeNull();
});

test("initialize speaks the version that it is asked for, and else the newest that has it", async () => {
  await using server = await TestServer.start();
  const robot = server.bot("robot", server.person("ada"));
  for (const [asked, spoken] of [["2025-11-25", "2025-11-25"], ["2025-06-18", "2025-06-18"], ["2025-03-26", "2025-03-26"], ["2024-11-05", "2024-11-05"], ["2026-07-28", "2025-11-25"], ["1999-01-01", "2025-11-25"], [undefined, "2025-11-25"]]) {
    const answer = await ask(robot, "initialize", { protocolVersion: asked, capabilities: {}, clientInfo: { name: "a test", version: "1" } });
    expect([asked, answer.status, answer.body]).toEqual([asked, 200, { jsonrpc: "2.0", id: 7, result: { protocolVersion: spoken!, capabilities: { tools: {} }, serverInfo: { name: "moot", version }, instructions: INSTRUCTIONS } }]);
    expect([answer.headers.get("mcp-session-id"), answer.headers.get("cache-control"), answer.headers.get("content-type")]).toEqual([null, "no-store", expect.stringContaining("application/json")]);
  }
  expect((await ask(robot, "ping")).body).toEqual({ jsonrpc: "2.0", id: 7, result: {} });
});

test("server/discover, of the version that has no initialize", async () => {
  await using server = await TestServer.start();
  const robot = server.bot("robot", server.person("ada"));
  expect((await ask(robot, "server/discover", {}, NEWEST)).body!.result).toEqual({
    resultType: "complete", supportedVersions: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ttlMs: 0, cacheScope: "private",
    _meta: { "io.modelcontextprotocol/serverInfo": { name: "moot", version } },
  });
  // It wants to know with each answer that it is whole, and for how long a list is good.
  expect((await ask(robot, "tools/list", {}, NEWEST)).body!.result).toMatchObject({ resultType: "complete", ttlMs: 0, cacheScope: "private" });
  expect((await ask(robot, "tools/call", { name: "server_info" }, NEWEST)).body!.result).toMatchObject({ resultType: "complete", isError: false });
  expect((await ask(robot, "tools/list")).body!.result).not.toHaveProperty("resultType");
});

test("a tool answers what the operation answers over HTTP, and everyone hears of it", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), robot = server.bot("robot", ada), ears = ada.listen();
  await ears.ready();
  const info = await robot.call("server.info");
  for (const args of [undefined, {}, null]) expect((await call(robot, "server_info", args)).result).toEqual({ content: [{ type: "text", text: JSON.stringify(info) }], structuredContent: info, isError: false });

  const said = { channel: "general", text: "The rack is in." }, refused = await call(robot, "message_send", said);
  expect([refused.result.isError, refused.result.structuredContent.error]).toEqual([true, { code: "forbidden", message: "Join #general first.", field: null, retry_after: null }]);
  expect(JSON.parse(refused.result.content[0].text)).toEqual(refused.result.structuredContent);
  expect((await call(robot, "channel_join", { channel: "general" })).result.isError).toBe(false);
  const sent = (await call(robot, "message_send", said)).result;
  expect(sent).toMatchObject({ isError: false, structuredContent: { text: said.text, user_id: robot.id } });
  expect((await ears.until(({ type }) => type === "message.created")).data.message).toEqual(sent.structuredContent);
  expect(ears.frames.filter(({ type }) => type === "message.created")).toHaveLength(1);
});

test("what is wrong with a call is for the agent to read, with the code that HTTP gives", async () => {
  await using server = await TestServer.start({ limits: true });
  const ada = server.person("ada"), agent = server.token(ada, ada);
  await ada.call("channel.create", { name: "secret", kind: "private" });
  const robot = server.bot("robot", ada);
  for (const [one, name, args, code] of [
    [agent, "server_info", { nmae: "x" }, "invalid"], [agent, "channel_create", {}, "invalid"], [agent, "channel_show", [], "invalid"], [agent, "message_show", { message_id: 9 }, "not_found"],
    [agent, "channel_create", { name: "general" }, "conflict"], [robot, "workspace_update", { name: "x" }, "forbidden"], [robot, "channel_show", { channel: "secret" }, "not_found"], [robot, "message_list", { channel: "secret" }, "not_found"],
  ] as const) {
    const { result } = await call(one, name, args), { status: _, ...over } = await one.fails(name.replace("_", ".") as "server.info", args);
    expect([name, result.isError, result.structuredContent.error.code, result.structuredContent]).toEqual([name, true, code, { error: over }]);
  }
  expect((await call(robot, "channel_list", {})).result.structuredContent.items.map((channel: { name: string }) => channel.name)).toEqual(["general"]);
  // The limits are those of the operations.
  for (let i = 0; i < 20; i++) await call(robot, "search_messages", { query: "x" });
  expect((await call(robot, "search_messages", { query: "x" })).result.structuredContent.error).toMatchObject({ code: "rate_limited", retry_after: 1 });
});

test("what is no tool, and no method, is an error of the protocol", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), agent = server.token(ada, ada);
  for (const name of [...opIds.filter((op) => !OPS[op].mcp).map((op) => op.replace(".", "_")), "server.info", "message", "", "constructor", "__proto__"])
    expect([name, await call(agent, name)]).toEqual([name, { jsonrpc: "2.0", id: 7, error: { code: -32602, message: `There is no tool called ${name}.` } }]);
  const none = { jsonrpc: "2.0", id: 7, error: { code: -32601, message: "There is no such method." } };
  for (const method of ["resources/list", "prompts/list", "constructor"]) {
    expect(await ask(agent, method)).toMatchObject({ status: 200, body: none });
    expect(await ask(agent, method, {}, NEWEST)).toMatchObject({ status: 404, body: none });
  }
});

test("one message for each POST, and nothing else", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), agent = server.token(ada, ada);
  // Nobody waits for an answer to these.
  for (const body of [{ jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } }, { jsonrpc: "2.0", result: {} }]) expect(await post(agent, body)).toMatchObject({ status: 202, body: undefined });
  // A tool that is called without an id does nothing.
  await post(agent, { jsonrpc: "2.0", method: "tools/call", params: { name: "channel_create", arguments: { name: "plans" } } });
  expect((await ada.call("channel.list")).count).toBe(1);

  const ping = { jsonrpc: "2.0", id: "a", method: "ping" }, refused = { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Send one JSON-RPC 2.0 message." } };
  expect((await post(agent, ping)).body!.id).toBe("a");
  for (const body of [[ping], [ping, ping], [], "ping", 1, null, { ...ping, jsonrpc: "1.0" }, { ...ping, params: [] }, { ...ping, method: 1 }]) {
    const answer = await post(agent, body);
    expect([body, answer.status, { ...answer.body, id: null }]).toEqual([body, 400, refused]);
  }
  for (const [type, body, status] of [["application/json", "{", 400], ["text/plain", JSON.stringify(ping), 400], ["application/json", "x".repeat(300_000), 413]] as const) {
    const answer = await agent.fetch("/mcp", { method: "POST", headers: { "content-type": type }, body });
    expect([type, answer.status, await answer.json()]).toEqual([type, status, { jsonrpc: "2.0", id: null, error: { code: -32700, message: expect.any(String) } }]);
  }
  for (const method of ["GET", "DELETE", "PUT"]) {
    const answer = await agent.fetch("/mcp", { method });
    expect([answer.status, answer.headers.get("allow"), answer.headers.get("x-content-type-options")]).toEqual([405, "POST", "nosniff"]);
  }
  expect(server.logged).toEqual([]);
});

test("a token that ends is refused with the next call", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), cleo = server.person("cleo", "admin"), robot = server.bot("robot", cleo);
  expect((await ask(robot, "ping")).status).toBe(200);
  await ada.call("user.set_role", { user: "cleo", role: "member" });
  expect((await ask(robot, "ping")).status).toBe(401);
});
