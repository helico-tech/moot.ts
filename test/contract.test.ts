/** The product stays on its rails: testing.md, section 2.4. */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import path from "node:path";
import { opIds, OPS } from "../src/api/ops";
import type { Json } from "../src/api/schema";
import { ERRORS } from "../src/api/types";
import { asset } from "../src/server/http";
import { openapi } from "../src/api/openapi";
import { furnish, SAMPLES } from "./samples";
import { TestServer } from "./server";

const ROOT = path.resolve(import.meta.dir, "..");
const doc = (name: string) => Bun.file(path.join(ROOT, "docs", name)).text();
/** The rows of the table under a heading, each cell without the space around it. */
const rows = (page: string, heading: string) =>
  page.split(`\n## ${heading}\n`)[1]!.split("\n## ")[0]!.split("\n").filter((line) => line.startsWith("|")).slice(2).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));

test("docs/openapi.json is that of the operation table", async () => {
  const check = Bun.spawn([process.execPath, "scripts/gen.ts", "--check"], { cwd: ROOT, stderr: "pipe" });
  expect(await new Response(check.stderr).text()).toBe("");
  expect(await check.exited).toBe(0);
});

test("docs/architecture.md lists every operation, with its kind, who may call it and whether it is an MCP tool", async () => {
  const listed = rows(await doc("architecture.md"), "Operations (v1)").map(([name, kind, who, , mcp]) => [name!.replaceAll("`", ""), kind, who!.startsWith("anyone"), mcp]);
  expect(listed).toEqual(opIds.map((op) => [op, OPS[op].kind, OPS[op].who === "anyone", OPS[op].mcp ? "yes" : "no"]));
});

test("contract.md names the operations that need a session, and has a row of the access matrix for each operation", async () => {
  const page = await doc("design/contract.md");
  const named = [.../\*\*With a session\*\*[^]*?\n\n/.exec(page)![0].matchAll(/`([a-z]+\.[a-z_]+)`/g)].map(([, op]) => op!);
  expect(named.sort()).toEqual(opIds.filter((op) => OPS[op].session).sort());
  expect(rows(page, "9. Access matrix").map(([op]) => op!.replaceAll("`", ""))).toEqual(opIds);
});

test("the MCP tools are the flagged operations, with their hints", async () => {
  await using server = await TestServer.start();
  const robot = server.bot("robot", server.person("ada"));
  const { result } = (await (await robot.fetch("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json()) as { result: Json };
  expect(result.tools as unknown).toEqual(opIds.filter((op) => OPS[op].mcp).map((op) => ({
    name: op.replace(".", "_"), description: OPS[op].summary, inputSchema: OPS[op].in.json(),
    annotations: { readOnlyHint: OPS[op].kind === "query", destructiveHint: OPS[op].kind === "destructive", openWorldHint: true },
  })));
});

test("the instructions for agents are those of contract.md, word for word", async () => {
  const { INSTRUCTIONS } = await import("../src/server/mcp");
  const quote = (await doc("design/contract.md")).split("gives these instructions, word for word:")[1]!.split("\nHints per tool")[0]!;
  expect(INSTRUCTIONS).toBe(quote.split("\n").filter((line) => line.startsWith("> ")).map((line) => line.slice(2)).join(" "));
});

test("pages have the policy of contract.md, and their files the rest", async () => {
  const page = await doc("design/contract.md"), after = (text: string) => page.split(text)[1]!.split("`")[1]!.replace(/\s+/g, " ");
  const app = after("| `Content-Security-Policy` |"), notBuilt = after("says how to build it, under");
  expect(app).toStartWith("default-src 'none'; script-src 'self'");
  const file = (at: string, type: string, gzip: boolean) => [at, { path: at, type, gzip, body: new Blob(["x"]) }] as const;
  const built = new Map([file("/index.html", "text/html; charset=utf-8", false), file("/assets/app-1.js", "text/javascript", true)]);
  for (const at of ["/", "/c/1", "/nothing/here"]) {
    expect(asset(built, "GET", at).headers.toJSON()).toEqual({ "content-type": "text/html; charset=utf-8", "content-security-policy": app, "cache-control": "no-cache" });
    expect(asset(new Map(), "GET", at).headers.get("content-security-policy")).toBe(notBuilt);
  }
  expect(asset(built, "GET", "/assets/app-1.js").headers.toJSON()).toEqual({
    "content-type": "text/javascript", "content-security-policy": app, "cache-control": "public, max-age=31536000, immutable", "content-encoding": "gzip",
  });
  expect(asset(built, "GET", "/assets/app-2.js").status).toBe(404);
});

const COMMON = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin" };
test("an unknown address under /api is a 404 as JSON, and everything else is the web app", async () => {
  await using server = await TestServer.start();
  const ada = server.person("ada");
  for (const [method, at] of [
    ["GET", "/api"], ["POST", "/api"], ["GET", "/api/"], ["GET", "/api/nothing"], ["GET", "/api/v1"], ["GET", "/api/v2/x/y"], ["POST", "/api/v1/no.such"], ["POST", "/api/v1/__proto__"], ["POST", "/api/v1/constructor"],
    ["GET", "/api/v1/server.info"], ["OPTIONS", "/api/v1/server.info"], ["PUT", "/api/v1/server.info"], ["POST", "/api/v1/server.info/"], ["POST", "/api/v1/server%2Einfo"], ["POST", "/api/v1/events"], ["GET", "/api/v1/files"],
    ["POST", "/api/v1/openapi.json"], ["DELETE", "/files/1/x"], ["GET", "/files/1"], ["GET", "/hooks/x"],
  ] as const) {
    const answer = await ada.fetch(at, { method });
    expect([method, at, answer.status, await answer.json()]).toEqual([method, at, 404, { error: { code: "not_found", message: "There is nothing here.", field: null, retry_after: null } }]);
    expect(answer.headers.toJSON()).toMatchObject({ ...COMMON, "cache-control": "no-store" });
  }
  for (const at of ["/", "/c/1", "/nothing/here", "/apis", "/healthz/x"]) {
    const answer = await ada.fetch(at);
    expect([at, answer.status, answer.headers.get("content-type")]).toEqual([at, 200, "text/html; charset=utf-8"]);
    expect(answer.headers.toJSON()).toMatchObject(COMMON);
  }
  expect((await ada.fetch("/", { method: "POST" })).status).toBe(405);
  expect(await (await ada.fetch("/healthz")).text()).toBe("ok");
  expect(await (await ada.fetch("/api/v1/openapi.json")).json()).toEqual(JSON.parse(JSON.stringify(openapi())) as unknown);
});

test("an operation takes a JSON object, and says so when it gets something else", async () => {
  await using server = await TestServer.start();
  server.person("ada");
  const post = (type: string | undefined, body: string) => server.nobody().fetch("/api/v1/server.info", { method: "POST", body, headers: type === undefined ? {} : { "content-type": type } });
  const json = "application/json", longest = `{${" ".repeat(256 * 1024 - 2)}}`, notJson = "Send JSON, with Content-Type: application/json.";
  for (const [type, body] of [[json, ""], [json, "{}"], ["Application/JSON; charset=utf-8", " {\n} "], [json, longest]] as const) {
    const answer = await post(type, body);
    expect([answer.status, answer.headers.get("cache-control")]).toEqual([200, "no-store"]);
  }
  for (const [type, body, status, code, message] of [
    [json, '{"nmae": "x"}', 400, "invalid", "There is no field `nmae`. Known: none."], [json, "[]", 400, "invalid", "Send a JSON object."], [json, "null", 400, "invalid", "Send a JSON object."],
    [json, "{", 400, "invalid", "That is not JSON."], [json, `${longest} `, 413, "too_large", "That is too much for one request."], [undefined, "{}", 400, "invalid", notJson], ["text/plain", "{}", 400, "invalid", notJson],
    ["application/x-www-form-urlencoded", "", 400, "invalid", notJson], ["application/jsonp", "{}", 400, "invalid", notJson],
  ] as const) {
    const answer = await post(type, body);
    expect([answer.status, await answer.json()]).toEqual([status, { error: { code, message, field: null, retry_after: null } }]);
    expect(answer.headers.toJSON()).toMatchObject({ ...COMMON, "cache-control": "no-store" });
  }
});

/** Everything in which a value is not what its JSON Schema says. An answer has every field, and no other. */
function wrong(schema: Json, value: unknown, at: string): string[] {
  const { anyOf, type, properties = {}, items } = schema as { anyOf?: Json[]; type?: string; properties?: Record<string, Json>; items?: Json };
  if (anyOf) return anyOf.some((one) => !wrong(one, value, at).length) ? [] : [`${at} fits none: ${JSON.stringify(value)}`];
  if (schema.const !== undefined || schema.enum) return ((schema.enum as unknown[] | undefined) ?? [schema.const]).includes(value) ? [] : [`${at} is ${JSON.stringify(value)}`];
  if (type === "null") return value === null ? [] : [`${at} is not null`];
  if (type === "array") return Array.isArray(value) ? value.flatMap((one, i) => wrong(items!, one, `${at}[${i}]`)) : [`${at} is no list`];
  if (type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return [`${at} is no object`];
    const missing = ((schema.required as string[] | undefined) ?? []).filter((name) => !(name in value)).map((name) => `${at}.${name} is missing`);
    return [...missing, ...Object.entries(value).flatMap(([name, one]) => (Object.hasOwn(properties, name) ? wrong(properties[name]!, one, `${at}.${name}`) : [`${at}.${name} is not in the schema`]))];
  }
  return (type === "integer" ? Number.isSafeInteger(value) : typeof value === type) ? [] : [`${at} is no ${type}: ${JSON.stringify(value)}`];
}

describe("every answer is what the table promises", () => {
  test("of an operation that works", async () => {
    for (const op of opIds) {
      await using server = await TestServer.start({ demo: true });
      const { ada } = await furnish(server), before = newest(server);
      const answer = await ada.raw(op, SAMPLES[op]), body = await answer.json();
      expect([op, answer.status, answer.status === 200 ? wrong(OPS[op].out.json(), body, op) : body]).toEqual(op === "setup.complete" ? [op, 409, expect.anything()] : [op, 200, []]);
      expect(answer.headers.toJSON()).toMatchObject({ ...COMMON, "cache-control": "no-store", "content-type": expect.stringContaining("application/json") });
      if (OPS[op].kind === "query") expect([op, newest(server)]).toEqual([op, before]);
      expect(server.logged).toEqual([]);
    }
  });
  test("of one that does not", async () => {
    await using server = await TestServer.start({ limits: true, maxUpload: 10 });
    const ada = server.person("ada"), ben = server.person("ben"), nobody = server.nobody();
    const cases: [string, () => Promise<Response>][] = [
      ["invalid", () => ada.raw("channel.create", { name: "?" })], ["unauthorized", () => nobody.raw("client.boot")], ["forbidden", () => ben.raw("workspace.update", { name: "x" })], ["not_found", () => ada.raw("message.show", { message_id: 9 })],
      ["conflict", () => ada.raw("channel.create", { name: "general" })], ["too_large", () => ada.upload("a.txt", "12345678901")], ["unauthorized", () => nobody.upload("a.txt", "1")], ["invalid", () => ada.upload("", "1")],
      ["not_found", () => ada.fetch("/files/9/a.txt")], ["unauthorized", () => nobody.fetch("/files/9/a.txt")], ["not_found", () => nobody.fetch("/hooks/x", { method: "POST", body: "{}" })], ["invalid", () => ada.fetch("/api/v1/events")],
      ["unauthorized", () => nobody.fetch("/mcp", { method: "POST", body: "{}" })],
    ];
    for (const [code, asked] of cases) await isError(code, await asked());
    for (let i = 0; i < 20; i++) expect((await ada.raw("search.messages", { query: "x" })).status).toBe(200);
    const late = await ada.raw("search.messages", { query: "x" });
    expect(late.headers.get("retry-after")).toBe("1");
    await isError("rate_limited", late);
  });
});
const newest = (server: TestServer) => server.app.store.read((tx) => tx.one<{ seq: number }>("SELECT max(seq) AS seq FROM events")!.seq);
async function isError(code: string, answer: Response) {
  const { error, ...rest } = (await answer.json()) as { error: { code: keyof typeof ERRORS; message: string; field: string | null; retry_after: number | null } };
  expect([error.code, answer.status, rest, Object.keys(error)]).toEqual([code as keyof typeof ERRORS, ERRORS[error.code].status, {}, ["code", "message", "field", "retry_after"]]);
  expect(error.message).toMatch(/^\S.{8}/su);
  expect(error.retry_after === null).toBe(code !== "rate_limited");
  expect(answer.headers.toJSON()).toMatchObject({ ...COMMON, "cache-control": "no-store" });
}

test("the errors of contract.md are those of the table, with their status and exit code", async () => {
  const listed = (await doc("design/contract.md")).split("| Code | HTTP | CLI exit |")[1]!.split("\n\n")[0]!.split("\n").slice(2).map((line) => line.split("|").slice(1, 4).map((cell) => cell.replaceAll("`", "").trim()));
  expect(listed).toEqual(Object.entries(ERRORS).map(([code, { status, exit }]) => [code, String(status), String(exit)]));
});

test("only the store has SQL", () => {
  const source = path.join(ROOT, "src"), all = readdirSync(source, { recursive: true, encoding: "utf8" }).filter((file) => /\.ts$/.test(file));
  return Promise.all(all.map(async (file) => ({ file, text: await Bun.file(path.join(source, file)).text() }))).then((files) => {
    // `serve` has the lock of its folder, which is a database without tables.
    expect(files.filter(({ text }) => /["']bun:sqlite["']/.test(text)).map(({ file }) => file).sort()).toEqual(["cli/serve.ts", "server/store.ts"]);
    const sql = /["'`]\s*(SELECT .* FROM|INSERT INTO|UPDATE \w+ SET|DELETE FROM|PRAGMA) /;
    expect(files.filter(({ file, text }) => !file.startsWith("server/store") && file !== "cli/serve.ts" && sql.test(text)).map(({ file }) => file)).toEqual([]);
  });
});

test("every migration file is in the list", async () => {
  const files = readdirSync(path.join(ROOT, "src/server/migrations")).filter((name) => name.endsWith(".sql"));
  const store = await Bun.file(path.join(ROOT, "src/server/store.ts")).text();
  for (const file of files) expect(store).toContain(`./migrations/${file}`);
  expect((await import("../src/server/store")).DATABASE_VERSION).toBe(files.length);
});

test("nothing is imported against the direction of architecture.md", async () => {
  const from = async (folder: string, allowed: RegExp) => {
    const wrong: string[] = [];
    for (const file of readdirSync(path.join(ROOT, folder), { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".ts")) continue;
      for (const [, name] of (await Bun.file(path.join(ROOT, folder, file)).text()).matchAll(/^(?:import|export)\b[^"]*?from "([^"]+)"/gm)) {
        const at = name!.startsWith(".") ? path.relative(ROOT, path.resolve(ROOT, folder, path.dirname(file), name!)) : name!;
        if (!allowed.test(at)) wrong.push(`${folder}/${file}: ${at}`);
      }
    }
    return wrong;
  };
  expect(await from("src/api", /^(src\/api\/|src\/version$|package\.json$)/)).toEqual([]);
  expect(await from("src/server", /^(src\/api\/|src\/server\/|src\/version$|bun(:|$)|node:)/)).toEqual([]);
  expect(await from("src/cli", /^(src\/|bun(:|$)|node:|package\.json$)/)).toEqual([]);
});
