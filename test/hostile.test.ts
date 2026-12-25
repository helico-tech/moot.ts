/** Junk never breaks the server: testing.md, sections 2.5 and 9. The table and `samples.ts` drive it. Uploads are in files.test.ts, passwords in auth.test.ts and limits.test.ts. */
import { afterEach, describe, expect, test, vi } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { opIds, OPS } from "../src/api/ops";
import { type ErrorCode, ERRORS } from "../src/api/types";
import { furnish, LINK, SAMPLES } from "./samples";
import { type Client, PASSWORD, TestServer, Wire } from "./server";

const LONG = `"${"a".repeat(1_000_000)}"`;
/** As the whole body. */
const BODIES: (string | Uint8Array<ArrayBuffer>)[] = ["", "null", "[]", "1", "{", Uint8Array.from([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]), "[".repeat(10_000) + "]".repeat(10_000), "a".repeat(2_000_000)];
/** In the place of one field, as it stands in the JSON. */
const VALUES = [
  "null", "true", "-1", "0", "1.5", "9223372036854775807", "1e400", '""', '"\\u0000"', '"\\ud800"', '"\\u202e"', '"\' OR 1=1 --"', '"\\" NEAR( *"', '"../../etc/passwd"', '"%"', "[]", "{}", "[null]", "[[]]", LONG,
];
const JSON_TYPE = "application/json";

/** Every answer is a 200, or a 4xx with a code of the contract. A 429 would hide what the input does. */
async function fine(what: string, answer: Response) {
  const { status } = answer, text = await answer.text(), code = (JSON.parse(text) as { error?: { code: ErrorCode } }).error?.code;
  if (status !== 200 && !(status >= 400 && status < 429 && code && ERRORS[code]?.status === status)) throw new Error(`${what}: ${status} ${text}`);
  return status;
}

/** Nothing died: a message is still taken, and heard. */
async function stillThere(server: TestServer, one: Client) {
  const ears = one.listen();
  await ears.ready();
  await one.call("message.send", { channel: "general", text: "still here" });
  await ears.until(({ data }) => data.message?.text === "still here");
  expect(server.logged).toEqual([]);
}

test("junk in the place of a body or of one field gets an answer, from every operation", async () => {
  // As the demo is: nothing leaves this machine.
  await using server = await TestServer.start({ demo: true });
  let { ada } = await furnish(server);
  const send = async (op: string, body: string | Uint8Array<ArrayBuffer>, what: string, type = JSON_TYPE) => {
    const status = await fine(`${op} with ${what}`, await ada.fetch(`/api/v1/${op}`, { method: "POST", headers: { "content-type": type }, body }));
    if (status === 200) ada = server.session(ada); // it may have signed her out, and then all that follows is a 401
    return status;
  };
  for (const op of opIds) {
    for (const body of BODIES) await send(op, body, `the body ${String(body.slice(0, 20))}`);
    const sample = SAMPLES[op] as Record<string, unknown>;
    for (const field of [...Object.keys(OPS[op].in.fields), "no_such_field", "__proto__"]) {
      const rest = Object.entries(sample).filter(([name]) => name !== field).map(([name, value]) => `${JSON.stringify(name)}: ${JSON.stringify(value)}`);
      for (const value of field.startsWith("_") ? ["1", "{}"] : VALUES) {
        const status = await send(op, `{${[...rest, `"${field}": ${value}`].join(", ")}}`, `${field}: ${value.slice(0, 30)}`);
        if (!Object.hasOwn(OPS[op].in.fields, field)) expect([op, field, value.slice(0, 30), status < 400]).toEqual([op, field, value.slice(0, 30), false]);
      }
    }
    expect(await send(op, JSON.stringify(sample), "text/plain", "text/plain")).toBe(400);
  }
  await stillThere(server, ada);
}, 30_000);

test("a length that is not true, and bytes that are no HTTP", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada"), head = (op: string, more: string) => `POST /api/v1/${op} HTTP/1.1\r\nhost: ${server.url.slice(7)}\r\ncookie: ${ada.headers.cookie}\r\nsec-fetch-site: same-origin\r\ncontent-type: ${JSON_TYPE}\r\n${more}\r\n\r\n`;
  // Too short: what comes after it is junk. Too long: nothing comes, and the client goes.
  for (const op of opIds) {
    const short = new Wire(server.url, `${head(op, "content-length: 1")}{}`);
    await short.closed.promise;
    expect([op, short.text.split("\r\n")[0]]).toEqual([op, "HTTP/1.1 400 Bad Request"]);
    const long = new Wire(server.url, `${head(op, "content-length: 1000")}{}`);
    long.socket.end();
    await long.closed.promise;
  }
  for (const sent of [
    "junk\r\n\r\n", "GET / HTTP/1.1\r\n\r\n", head("server.info", "content-length: -1"), head("server.info", "content-length: x"), `${head("server.info", "transfer-encoding: chunked")}zz\r\n{}\r\n`,
    `${head("server.info", "content-length: 2\r\ntransfer-encoding: chunked")}0\r\n\r\n`, `GET / HTTP/1.1\r\nhost: x\r\nx: ${"a".repeat(100_000)}\r\n\r\n`,
  ]) {
    const wire = new Wire(server.url, sent);
    await wire.closed.promise;
    expect([sent.slice(0, 200), wire.text.split("\r\n")[0]]).toEqual([sent.slice(0, 200), expect.stringMatching(/^HTTP\/1.1 4\d\d/)]);
  }
  await stillThere(server, ada);
});

describe("a body that never ends", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  test("is given up after 30 seconds", async () => {
    await using server = await TestServer.start();
    server.person("ada");
    const real = setTimeout;
    vi.stubGlobal("setTimeout", (work: () => void, ms: number, ...rest: unknown[]) => real(work, ms === 30_000 ? 20 : ms, ...rest));
    for (const sent of ["content-length: 9\r\n\r\n{}", "transfer-encoding: chunked\r\n\r\n2\r\n{}\r\n"]) {
      const wire = new Wire(server.url, `POST /api/v1/server.info HTTP/1.1\r\nhost: x\r\ncontent-type: ${JSON_TYPE}\r\n${sent}`);
      await wire.until(() => wire.text.includes("retry_after"));
      expect([wire.text.slice(0, 12), wire.text.includes("The request broke off.")]).toEqual(["HTTP/1.1 400", true]);
      wire.socket.destroy();
    }
  });
});

test("junk in /mcp and /hooks gets an answer too", async () => {
  await using server = await TestServer.start({ demo: true });
  const { ada, robot } = await furnish(server), agent = server.token(ada, ada), nobody = server.nobody();
  await ada.call("channel.add_member", { channel: "general", user: "robot" });
  const mcp = async (body: string | Uint8Array<ArrayBuffer>, what: string) => {
    const answer = await agent.fetch("/mcp", { method: "POST", headers: { "content-type": JSON_TYPE }, body }), text = await answer.text();
    expect([what, answer.status, [200, 202, 400, 413].includes(answer.status), text.includes('"internal"')]).toEqual([what, answer.status, true, false]);
    if (answer.status === 202) return;
    const { jsonrpc, result, error } = JSON.parse(text) as { jsonrpc: string; result?: { isError?: boolean; structuredContent: { error: { code: ErrorCode } } }; error?: { code: number; message: string } };
    expect([what, jsonrpc, (result === undefined) !== (error === undefined)]).toEqual([what, "2.0", true]);
    if (result?.isError) expect([what, ERRORS[result.structuredContent.error.code]?.status]).not.toEqual([what, undefined]);
  };
  for (const body of BODIES) await mcp(body, `the body ${String(body.slice(0, 20))}`);
  const call = { jsonrpc: '"2.0"', id: "1", method: '"tools/call"', params: '{"name": "channel_show", "arguments": {"channel": "plans"}}' }, json = (all: Record<string, string>) => `{${Object.entries(all).map(([name, value]) => `"${name}": ${value}`).join(", ")}}`;
  for (const value of VALUES) {
    for (const field of ["jsonrpc", "id", "method", "params"]) await mcp(json({ ...call, [field]: value }), `${field}: ${value.slice(0, 30)}`);
    for (const field of ["name", "arguments"]) await mcp(json({ ...call, params: json({ name: '"channel_show"', arguments: "{}", [field]: value }) }), `params.${field}: ${value.slice(0, 30)}`);
    for (const op of opIds.filter((op) => OPS[op].mcp)) {
      const [field] = Object.keys(OPS[op].in.fields);
      if (field) await mcp(json({ ...call, params: json({ name: `"${op.replace(".", "_")}"`, arguments: json({ [field]: value }) }) }), `${op}, ${field}: ${value.slice(0, 30)}`);
    }
  }
  const hook = (body: string | Uint8Array<ArrayBuffer>, what: string, to = LINK) => nobody.fetch(`/hooks/${to}`, { method: "POST", body }).then(async (answer) => (answer.status === 200 ? expect(await answer.text()).toBe("ok") : fine(what, answer)));
  for (const body of BODIES) await hook(body, `/hooks with the body ${String(body.slice(0, 20))}`);
  for (const value of VALUES) for (const field of ["text", "username", "__proto__"]) await hook(`{"text": "Build 212 passed", "${field}": ${value}}`, `/hooks with ${field}: ${value.slice(0, 30)}`);
  for (const to of ["", "x", "%ff", "../x", `${LINK}/`, "a".repeat(5000), "%00"]) expect([to.slice(0, 9), (await nobody.fetch(`/hooks/${to}`, { method: "POST", body: "{}" })).status]).toEqual([to.slice(0, 9), to === "../x" ? 405 : 404]);
  await stillThere(server, robot);
}, 20_000);

test("junk in an address", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada");
  for (const id of ["0", "-1", "x", "1e3", "9223372036854775807", "%31", "%ff", "%00", "' OR 1=1", "a".repeat(5000)]) await fine(`/files/${id}`, await ada.fetch(`/files/${id}/a.png`));
  for (const query of ["name=%ff", "name=%00", "name=..", "name=a&width=1e400&height=x", "name=a&name=b", `name=${"a".repeat(9000)}`]) expect([query.slice(0, 40), await fine(query, await ada.fetch(`/api/v1/files?${query}`, { method: "POST", body: "a" }))]).toEqual([query.slice(0, 40), 200]);
  for (const query of ["", "?name=", "?nmae=x"]) expect(await fine(query, await ada.fetch(`/api/v1/files${query}`, { method: "POST", body: "a" }))).toBe(400);
  await stillThere(server, ada);
});

/** testing.md, section 9.2. In a browser each would set `window.pwned`. */
const TRIES = [
  "<script>window.pwned=1</script>", "<img src=x onerror=window.pwned=1>", "[x](javascript:window.pwned=1)", "[x](JaVaScRiPt&colon;window.pwned=1)", "[x](data:text/html,<script>window.pwned=1</script>)", "[x](vbscript:x)",
  "![x](https://attacker.example/x.png)", "[x](//attacker.example)", '"><svg onload=window.pwned=1>', "${window.pwned=1}", "{{constructor.constructor('window.pwned=1')()}}", "\u202Egnp.exe", "\u0000", "@everyone</b></div></script>",
];
test("text that tries to run is kept as it was typed, or refused where a name cannot have it", async () => {
  await using server = await TestServer.start();
  const { ada } = await furnish(server), nobody = server.nobody();
  await ada.call("channel.add_member", { channel: "general", user: "robot" });
  for (const [i, typed] of TRIES.entries()) {
    const clean = typed.replace(/[\u202e\u0000]/g, "");
    for (const op of ["channel.create", "user.update"] as const) expect([typed, (await ada.fails(op, op === "channel.create" ? { name: typed } : { handle: typed })).code]).toEqual([typed, "invalid"]);
    if (!clean) {
      expect((await ada.fails("message.send", { channel: "plans", text: typed })).code).toBe("invalid");
      expect((await ada.fails("user.update", { name: typed })).code).toBe("invalid");
      continue;
    }
    expect((await ada.call("message.send", { channel: "plans", text: typed })).text).toBe(typed); // which way it reads is up to the page
    expect((await ada.call("channel.create", { name: `c-${i}`, topic: typed })).topic).toBe(clean);
    expect((await ada.call("user.update", { name: typed, status: typed })).user).toMatchObject({ name: clean, status: clean });
    expect((await ada.call("workspace.update", { name: typed })).name).toBe(clean);
    const file = (await (await ada.upload(typed, "x")).json()) as { name: string; url: string }, last = clean.split(/[/\\]/).at(-1)!;
    expect(file.name).toBe(last);
    const download = await ada.fetch(file.url);
    expect([download.headers.get("content-disposition")!.startsWith("attachment; filename="), download.headers.get("content-security-policy")]).toEqual([true, "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox"]);
    expect((await nobody.fetch(`/hooks/${LINK}`, { method: "POST", body: JSON.stringify({ text: typed }) })).status).toBe(200);
    expect((await ada.call("message.list", { channel: "general", limit: 1 })).items[0]!.text).toBe(typed);
    expect((await ada.call("search.messages", { query: typed })).items[0]?.text).toBe(typed);
  }
  expect(server.logged).toEqual([]);
});

describe("links, passwords and tokens: testing.md, section 9.5", () => {
  test("two people race for the last use of an invite, and one gets in", async () => {
    await using server = await TestServer.start();
    const ada = server.person("ada"), { url } = await ada.call("invite.create", { max_uses: 1 }), token = url.split("#")[1]!;
    const both = await Promise.all(["ben", "cara"].map((handle) => server.nobody().raw("invite.accept", { token, handle, name: handle, password: PASSWORD })));
    expect(both.map(({ status }) => status).sort()).toEqual([200, 410]);
    expect((await ada.call("user.list")).count).toBe(2);
  });
  test("nothing secret is in the database or in the log", async () => {
    await using server = await TestServer.start({ disk: true, demo: true });
    const ada = server.person("ada"), bot = server.bot("robot", ada), ben = server.person("ben");
    const cookie = async (one: Promise<Response>) => (await one).headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!;
    const links = [(await ada.call("invite.create", {})).url, (await ada.call("user.reset_link", { user: "ben" })).url, (await ada.call("webhook.create", { kind: "incoming", name: "x", channel: "general" })).url!].map((url) => url.split(/[#/]/).at(-1)!);
    const password = "my very own password", secrets = [
      ...links, (await ada.call("token.create", { name: "x" })).secret, password, ada.headers.cookie!.split("=")[1]!, bot.headers.authorization!.slice(7),
      await cookie(server.nobody().raw("invite.accept", { token: links[0], handle: "cara", name: "Cara", password })), await cookie(server.nobody().raw("auth.login", { handle: "cara", password })),
    ];
    await server.nobody().call("auth.reset_password", { token: links[1]!, password });
    await server.nobody().fails("auth.login", { handle: "ben", password: `${password}!` });
    expect((await ben.fails("client.boot")).status).toBe(401);
    const files = ["moot.db", "moot.db-wal"].map((name) => readFileSync(path.join(server.dir, name))), all = Buffer.concat([...files, Buffer.from(server.logged.join("\n"))]);
    expect(all.includes("Harbour Bikes")).toBe(true);
    expect(secrets.filter((one) => one.length < 15 || all.includes(one))).toEqual([]);
  });
});
