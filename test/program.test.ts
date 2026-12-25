/** The compiled program, as it runs on somebody's machine: its folder, its end, its backups, and clients that misbehave. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DATABASE_VERSION } from "../src/server/store";
import { version } from "../src/version";
import { Client, Listener, NOW, PASSWORD, type TestServer, Wire } from "./server";

const ROOT = path.resolve(import.meta.dir, ".."), MOOT = path.join(ROOT, "dist/moot-program"), RELEASE = `${MOOT}-release`;
const homes: string[] = [], running = new Set<Bun.Subprocess>();
beforeAll(async () => {
  for (const [out, flags] of [[MOOT, ["--test"]], [RELEASE, []]] as const) {
    const build = Bun.spawn([process.execPath, "scripts/build.ts", ...flags, "--out", out], { cwd: ROOT, stdout: "ignore", stderr: "pipe" });
    if (await build.exited) throw new Error(await new Response(build.stderr).text());
  }
}, 60_000);
afterAll(() => {
  for (const child of running) child.kill("SIGKILL");
  for (const home of homes) rmSync(home, { recursive: true, force: true });
  for (const file of [MOOT, RELEASE]) rmSync(file, { force: true });
});
const newHome = () => { const home = mkdtempSync(path.join(tmpdir(), "moot-program-")); homes.push(home); return home; };

type Run = { env?: Record<string, string>; program?: string };
const spawn = (args: string[], { env = {}, program = MOOT }: Run = {}) =>
  Bun.spawn([program, ...args], { env: { PATH: process.env.PATH ?? "", HOME: tmpdir(), MOOT_TEST_LIMITS: "off", ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
async function moot(...args: string[]) {
  const child = spawn(args), [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, out, err };
}
/** `lines`: how many it prints before it waits. The second one is the setup link. */
async function serve(data: string, { lines = 1, ...run }: Run & { lines?: number } = {}) {
  const child = spawn(["serve", "--addr", "127.0.0.1:0", "--data", data], run), log = new Response(child.stderr).text(), reader = child.stdout.getReader();
  running.add(child);
  let out = "";
  while (out.split("\n").length <= lines) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`it stopped: ${out}${await log}`);
    out += new TextDecoder().decode(value);
  }
  const url = /^Listening on (\S+)/.exec(out)![1]!, end = async (signal: NodeJS.Signals) => { child.kill(signal); const code = await child.exited; running.delete(child); return { code, log: await log }; };
  return { url, pid: child.pid, link: /^Set up moot: (\S+)$/m.exec(out)?.[1], stop: () => end("SIGTERM"), kill: () => end("SIGKILL") };
}
/** The helpers of a person need no more of a server than its address. */
const at = (url: string, handle = "nobody", headers: Record<string, string> = { origin: url }, id = 0) => new Client({ url } as TestServer, id, handle, headers);
/** Whoever signs in with this call. */
async function enters(url: string, op: "setup.complete" | "invite.accept" | "auth.login", input: Record<string, string>) {
  const answer = await at(url).raw(op, { password: PASSWORD, ...input }), body = (await answer.json()) as { user: { id: number; handle: string } };
  expect([op, answer.status, body]).toEqual([op, 200, expect.anything()]);
  return at(url, body.user.handle, { origin: url, cookie: answer.headers.get("set-cookie")!.split(";")[0]! }, body.user.id);
}
const tokenOf = (link: string) => link.split("#")[1]!;
const setUp = (server: { url: string; link: string | undefined }) => enters(server.url, "setup.complete", { token: tokenOf(server.link!), workspace_name: "Harbour Bikes", handle: "ada", name: "Ada" });
/** The same person, on a server that has another address now. */
const again = (one: Client, url: string) => at(url, one.handle, { ...one.headers, origin: url }, one.id);
const texts = async (one: Client) => {
  const all: string[] = [];
  for (let before = Number.MAX_SAFE_INTEGER; ;) {
    const page = await one.call("message.list", { channel: "general", before, limit: 200 });
    all.unshift(...page.items.map(({ text }) => text));
    if (!page.has_older) return all;
    before = page.items[0]!.id;
  }
};

describe("one folder", () => {
  const data = () => path.join(newHome(), "a folder", "moot");
  /** The mode of everything in it. */
  const modes = (folder: string) => Object.fromEntries(readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => [name.replace(/[0-9a-f]{64}/, "…").replace(/^files\/[0-9a-f]{2}\b/, "files/xx"), (statSync(path.join(folder, name)).mode & 0o777).toString(8)]));

  test("set up, signalled and started again: its links, its modes, and a stream that is told to come back", async () => {
    const folder = data(), first = await serve(folder, { lines: 2 });
    expect((statSync(folder).mode & 0o777).toString(8)).toBe("700");
    // Another link, beside the running server, and the one before works no more.
    const other = await moot("setup-link", "--data", folder, "--addr", first.url.slice(7));
    expect([other.code, other.err, other.out]).toEqual([0, "", expect.stringMatching(new RegExp(`^${first.url}/setup#[\\w-]{43}\n$`))]);
    expect(await at(first.url).fails("setup.complete", { token: tokenOf(first.link!), workspace_name: "x", handle: "x", name: "x", password: PASSWORD })).toMatchObject({ status: 404, message: "This setup link doesn’t work." });
    const ada = await setUp({ url: first.url, link: other.out.trim() });
    expect(await moot("setup-link", "--data", folder)).toEqual({ code: 5, out: "", err: "error: moot is already set up.\n" });
    expect((await ada.upload("rack.txt", "a rack")).status).toBe(200);
    expect(modes(folder)).toEqual({ "moot.db": "600", "moot.db-shm": "600", "moot.db-wal": "600", "moot.lock": "600", files: "700", "files/tmp": "700", "files/xx": "700", "files/xx/…": "600" });

    // One server per folder. The first one goes on.
    const second = await moot("serve", "--addr", "127.0.0.1:0", "--data", folder);
    expect(second).toEqual({ code: 1, out: "", err: `error: Another moot is already using ${folder}.\n` });
    const addr = first.url.slice(7), taken = await moot("serve", "--addr", addr, "--data", data());
    expect([taken.code, taken.out, taken.err]).toEqual([1, "", expect.stringMatching(new RegExp(`^error: Cannot listen on ${addr}: `))]);
    await ada.call("message.send", { channel: "general", text: "Hello" });

    const reset = await moot("reset-link", "ada", "--data", folder, "--url", "https://chat.example.com");
    expect([reset.code, reset.out]).toEqual([0, expect.stringMatching(/^https:\/\/chat\.example\.com\/reset#[\w-]{43}\n$/)]);
    expect(await moot("reset-link", "nobody", "--data", folder)).toEqual({ code: 4, out: "", err: "error: That person doesn’t exist.\n" });

    const ears = ada.listen();
    await ears.ready();
    const from = performance.now(), { code, log } = await first.stop();
    expect(await ears.closed.promise).toEqual({ code: 1001, reason: "restarting" });
    expect([code, performance.now() - from < 5000, log]).toEqual([0, true, `moot ${version}, data in ${folder}\nStopping\n`]);
    expect(readdirSync(folder).sort()).toEqual(["files", "moot.db", "moot.lock"]);

    const next = await serve(folder), back = again(ada, next.url);
    expect([next.link, await texts(back)]).toEqual([undefined, ["Hello"]]);
    const heard = new Listener(`${next.url.replace("http", "ws")}/api/v1/events`, back.headers);
    await heard.ready();
    await at(next.url).call("auth.reset_password", { token: tokenOf(reset.out.trim()), password: "a new password" });
    expect(await heard.closed.promise).toEqual({ code: 4401, reason: "signed out" });
    await enters(next.url, "auth.login", { handle: "ada", password: "a new password" });
    await next.stop();
  }, 20_000);

  test("a flag before the command counts, or is refused", async () => {
    const folder = data(), server = await serve(folder, { lines: 2 }), copy = path.join(newHome(), "backup"), nowhere = data();
    const at = (where: string) => [`--data=${where}`, `--addr=${server.url.slice(7)}`];
    const made = await moot(...at(folder), "setup-link");
    expect([made.code, made.err, made.out]).toEqual([0, "", expect.stringMatching(new RegExp(`^${server.url}/setup#`))]);
    await setUp({ url: server.url, link: made.out.trim() });
    expect(await moot(...at(folder), "reset-link", "ada")).toMatchObject({ code: 0, err: "" });
    expect(await moot(`--data=${folder}`, "backup", copy)).toMatchObject({ code: 0, err: "" });
    expect(existsSync(path.join(copy, "moot.db"))).toBe(true);
    expect(await moot(...at(folder), "serve")).toEqual({ code: 1, out: "", err: `error: Another moot is already using ${folder}.\n` });
    // Never the folder of whoever runs it.
    const env = { MOOT_DATA: folder }, run = async (...args: string[]) => { const child = spawn(args, { env }); return [await child.exited, await new Response(child.stdout).text(), await new Response(child.stderr).text()]; };
    for (const command of [["serve"], ["backup", `${copy}-2`], ["setup-link"], ["reset-link", "ada"]]) {
      if (command[0] !== "serve") expect((await run(`--data=${nowhere}`, ...command))[0]).toBe(4);
      expect(await run("--bogus", ...command)).toEqual([2, "", expect.stringContaining("unexpected argument '--bogus' found")]);
      expect(await run("--help", ...command)).toEqual([0, expect.stringContaining(`Usage: moot ${command[0]}`), ""]);
    }
    expect(existsSync(`${copy}-2`)).toBe(false);
    await server.stop();
  }, 20_000);

  test("one that is open to others keeps its mode, and what moot puts in it is closed", async () => {
    const folder = data();
    mkdirSync(folder, { recursive: true });
    chmodSync(folder, 0o755);
    const server = await serve(folder, { lines: 2 });
    expect([(statSync(folder).mode & 0o777).toString(8), modes(folder)]).toEqual(["755", { "moot.db": "600", "moot.db-shm": "600", "moot.db-wal": "600", "moot.lock": "600", files: "700", "files/tmp": "700" }]);
    await server.stop();
  });

  test("kill -9 loses nothing that was answered, and leaves no lock", async () => {
    const folder = data(), server = await serve(folder, { lines: 2 }), ada = await setUp(server), answered: string[] = [], enough = Promise.withResolvers<void>();
    const writers = Array.from({ length: 10 }, async (_, w) => {
      for (let i = 0; ; i++) {
        const text = `${w} says ${i}`;
        if (!(await ada.raw("message.send", { channel: "general", text }).then((answer) => answer.status === 200, () => false))) return;
        answered.push(text);
        if (answered.length === 200) enough.resolve();
      }
    });
    await enough.promise;
    await server.kill();
    await Promise.all(writers);
    const next = await serve(folder), kept = new Set(await texts(again(ada, next.url)));
    expect(answered.length).toBeGreaterThanOrEqual(200);
    expect(answered.filter((text) => !kept.has(text))).toEqual([]);
    await next.stop();
  }, 20_000);

  test("a backup while messages arrive is whole, and a server on it sends everyone back to the start", async () => {
    const folder = data(), copy = path.join(newHome(), "backup"), server = await serve(folder, { lines: 2 }), ada = await setUp(server), sent: string[] = [];
    const file = (await (await ada.upload("rack.txt", "a rack")).json()) as { id: number; url: string };
    await ada.call("message.send", { channel: "general", text: "With a file", files: [file.id] });
    let going = true, more = Promise.withResolvers<void>();
    const writer = (async () => { for (let i = 0; going; i++) { await ada.call("message.send", { channel: "general", text: `Number ${i}` }); sent.push(`Number ${i}`); if (i === 20) more.resolve(); } })();
    await more.promise;
    const before = [...sent], made = await moot("backup", copy, "--data", folder), { seq } = await ada.call("client.boot");
    going = false;
    await writer;
    expect([made.code, made.err, made.out]).toEqual([0, "", expect.stringMatching(/^.*\/backup: \d+ messages, 1 file, [\d.]+ MB\n$/)]);
    expect([existsSync(`${copy}.part`), modes(copy), (statSync(copy).mode & 0o777).toString(8)]).toEqual([false, { "moot.db": "600", files: "700", "files/xx": "700", "files/xx/…": "600" }, "700"]);
    expect(await moot("backup", copy, "--data", folder)).toEqual({ code: 5, out: "", err: `error: ${copy} is already there. Name a new folder.\n` });
    await server.stop();

    const restored = await serve(copy), back = again(ada, restored.url), kept = await texts(back);
    expect(kept.slice(0, before.length + 1)).toEqual(["With a file", ...before]);
    expect(kept.slice(1)).toEqual(sent.slice(0, kept.length - 1)); // one moment: nothing is missing in between
    expect(Number(/(\d+) messages/.exec(made.out)![1])).toBe(kept.length);
    expect(await (await back.fetch(file.url)).text()).toBe("a rack");
    for (const since of [seq, 1]) {
      const ears = back.listen(since);
      expect([await ears.closed.promise, ears.frames.map(({ type }) => type)]).toEqual([{ code: 1000, reason: "reset" }, ["reset"]]);
    }
    const boot = await back.call("client.boot"), ears = back.listen(boot.seq);
    expect(boot.seq).toBeGreaterThan(seq + 900_000);
    await ears.ready();
    await restored.stop();
  }, 20_000);

  test("a newer database is refused, and not changed", async () => {
    const folder = data(), server = await serve(folder, { lines: 2 }), ada = await setUp(server);
    await server.stop();
    const db = new Database(path.join(folder, "moot.db"));
    db.run(`PRAGMA user_version = ${DATABASE_VERSION + 1}`);
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
    // What a crash leaves: the newest write is in moot.db-wal only.
    db.run("UPDATE workspace SET name = 'From a newer moot'");
    const crashed = path.join(newHome(), "crashed");
    cpSync(folder, crashed, { recursive: true });
    rmSync(path.join(crashed, "moot.db-shm"));
    db.close();
    const words = `error: This data is from a newer moot (database version ${DATABASE_VERSION + 1}, this moot knows ${DATABASE_VERSION}). Install the newer version, or restore a backup.\n`;
    const read = () => ["moot.db", "moot.db-wal"].map((name) => Bun.hash(readFileSync(path.join(crashed, name))));
    const before = read();
    for (const args of [["serve", "--addr", "127.0.0.1:0"], ["setup-link"], ["reset-link", ada.handle], ["backup", path.join(newHome(), "copy")]]) {
      expect([args[0], await moot(...args, "--data", crashed)]).toEqual([args[0], { code: 1, out: "", err: words }]);
      expect([args[0], read()]).toEqual([args[0], before]);
    }
    expect(readdirSync(crashed).filter((name) => /\.v\d/.test(name))).toEqual([]);
  }, 20_000);

  test("a version before this one is brought up to date, with a copy of what it was", async () => {
    const folder = data();
    mkdirSync(folder, { recursive: true });
    const old = new Database(path.join(folder, "moot.db"), { create: true }), sql = (name: string) => readFileSync(path.join(ROOT, "src/server/migrations", name), "utf8");
    old.run(sql("0001_start.sql"));
    old.run(sql("0002_messages.sql"));
    old.run("PRAGMA user_version = 2");
    old.run(`INSERT INTO users (id, kind, handle, name, role, password_hash, created_at) VALUES (1, 'human', 'ada', 'Ada', 'owner', ?, 1)`, [await Bun.password.hash(PASSWORD, { algorithm: "argon2id", memoryCost: 8, timeCost: 1 })]);
    old.run("INSERT INTO channels (id, kind, name, created_by, created_at) VALUES (1, 'public', 'general', 1, 1)");
    old.run("INSERT INTO members (channel_id, user_id, joined_at) VALUES (1, 1, 1)");
    old.run("INSERT INTO messages (id, channel_id, user_id, text, created_at) VALUES (1, 1, 1, 'Written long ago', 1)");
    old.run("UPDATE workspace SET name = 'Harbour Bikes', general_id = 1");
    old.close();
    const server = await serve(folder), ada = await enters(server.url, "auth.login", { handle: "ada" });
    expect((await ada.call("search.messages", { query: "long" })).items.map(({ text }) => text)).toEqual(["Written long ago"]);
    await server.stop();
    const copy = new Database(path.join(folder, "moot.db.v2"), { readonly: true });
    expect([copy.query("PRAGMA user_version").get(), copy.query("SELECT text FROM messages").all(), (statSync(path.join(folder, "moot.db.v2")).mode & 0o777).toString(8)]).toEqual([{ user_version: 2 }, [{ text: "Written long ago" }], "600"]);
    copy.close();
  }, 20_000);
});

test("only a build for tests listens to the clock and the limits of a test", async () => {
  for (const [program, isTest] of [[MOOT, true], [RELEASE, false]] as const) {
    const server = await serve(path.join(newHome(), "data"), { program, env: { MOOT_TEST_NOW: String(NOW), MOOT_TEST_LIMITS: "off" }, lines: 2 }), ada = await setUp(server);
    const made = (await ada.call("client.boot")).me.user.created_at, sent: number[] = [];
    expect([program, made === NOW, Math.abs(made - Date.now()) < 60_000]).toEqual([program, isTest, !isTest]);
    for (let i = 0; i < 40; i++) sent.push((await ada.raw("message.send", { channel: "general", text: "x" })).status);
    expect([program, sent.includes(429)]).toEqual([program, !isTest]);
    await server.stop();
  }
}, 20_000);

describe("answers", () => {
  let server: Awaited<ReturnType<typeof serve>>, ada: Client;
  beforeAll(async () => { server = await serve(path.join(newHome(), "data"), { lines: 2 }); ada = await setUp(server); });
  afterAll(async () => { expect((await server.stop()).log).not.toContain("failed"); });
  const PAGE = readFileSync(path.join(ROOT, "docs/design/contract.md"), "utf8").split("| `Content-Security-Policy` |")[1]!.split("`")[1]!;
  const common = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin" };

  test("the web app: its page for every address, its files packed and kept", async () => {
    const page = await ada.fetch("/"), html = await page.text();
    for (const address of ["/", "/c/1", "/nothing/here", "/setup"]) {
      const answer = await ada.fetch(address);
      expect([address, answer.status, await answer.text()]).toEqual([address, 200, html]);
      expect(answer.headers.toJSON()).toMatchObject({ ...common, "content-type": "text/html; charset=utf-8", "content-security-policy": PAGE, "cache-control": "no-cache" });
    }
    const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(([, file]) => file!);
    expect(files.some((file) => file.endsWith(".js")) && files.some((file) => file.endsWith(".css"))).toBe(true);
    for (const file of files) {
      const answer = await ada.fetch(file, { decompress: false } as RequestInit), bytes = await answer.bytes();
      expect([file, answer.status, answer.headers.get("cache-control"), answer.headers.get("content-security-policy")]).toEqual([file, 200, "public, max-age=31536000, immutable", PAGE]);
      expect(answer.headers.toJSON()).toMatchObject(common);
      if (/\.(js|css)$/.test(file)) expect([file, answer.headers.get("content-encoding"), Bun.gunzipSync(bytes).length > bytes.length]).toEqual([file, "gzip", true]);
      const head = await ada.fetch(file, { method: "HEAD" });
      expect([file, head.status, head.headers.get("content-type"), await head.text()]).toEqual([file, 200, answer.headers.get("content-type"), ""]);
    }
    expect((await ada.fetch("/assets/app-of-yesterday.js")).status).toBe(404);
  });

  const big = Buffer.alloc(24_000_000, "0123456789abcdef");
  test("a file: whole, a part of it, its head, and nothing when the browser has it", async () => {
    const { url, size } = (await (await ada.upload("long.bin", big)).json()) as { url: string; size: number };
    expect(size).toBe(big.length);
    const get = (headers: Record<string, string> = {}, method = "GET") => ada.fetch(url, { method, headers }), whole = await get();
    expect([whole.status, whole.headers.get("content-length"), Buffer.from(await whole.arrayBuffer()).equals(big)]).toEqual([200, String(size), true]);
    for (const [range, status, part, text] of [
      ["bytes=0-3", 206, `bytes 0-3/${size}`, "0123"], ["bytes=16000010-16000011", 206, `bytes 16000010-16000011/${size}`, "ab"], ["bytes=-2", 206, `bytes ${size - 2}-${size - 1}/${size}`, "ef"], [`bytes=${size - 1}-`, 206, `bytes ${size - 1}-${size - 1}/${size}`, "f"],
      [`bytes=${size - 1}-${size + 9}`, 206, `bytes ${size - 1}-${size - 1}/${size}`, "f"], [`bytes=${size}-`, 416, `bytes */${size}`, ""], ["bytes=5-2", 416, `bytes */${size}`, ""], ["bytes=x", 416, `bytes */${size}`, ""],
    ] as const) {
      const answer = await get({ range });
      expect([range, answer.status, answer.headers.get("content-range"), await answer.text()]).toEqual([range, status, part, text]);
    }
    const head = await get({}, "HEAD"), tag = whole.headers.get("etag")!;
    expect([head.status, head.headers.get("content-length"), head.headers.get("etag"), await head.text()]).toEqual([200, String(size), tag, ""]);
    const kept = await get({ "if-none-match": tag });
    expect([kept.status, kept.headers.get("etag"), await kept.text()]).toEqual([304, tag, ""]);
  });

  test("clients that stop reading, break off, or never finish harm nobody else", async () => {
    const { url } = (await (await ada.upload("long.bin", big)).json()) as { url: string }, cookie = `host: ${server.url.slice(7)}\r\ncookie: ${ada.headers.cookie}\r\norigin: ${server.url}\r\n`;
    const slow = Array.from({ length: 20 }, () => new Wire(server.url, `GET ${url} HTTP/1.1\r\n${cookie}\r\n`));
    for (const one of slow) { await one.until(() => one.got.length > 0); one.socket.pause(); }
    const half = Array.from({ length: 50 }, () => new Wire(server.url, "POST /api/v1/server.info HTTP/1.1\r\nhost: x\r\n"));
    const parts = Array.from({ length: 5 }, () => new Wire(server.url, `POST /api/v1/files?name=x HTTP/1.1\r\n${cookie}content-length: 1000000\r\n\r\nthe first few bytes`));
    const ears = ada.listen();
    await ears.ready();
    for (let i = 0; i < 20; i++) await ada.call("message.send", { channel: "general", text: `Message ${i}` });
    await ears.until(({ data }) => data.message?.text === "Message 19");
    // One that reads again gets the rest of it.
    const patient = slow.pop()!;
    patient.socket.resume();
    await patient.until(() => patient.got.length > big.length, 10_000);
    expect(patient.got.subarray(patient.got.indexOf("\r\n\r\n") + 4).equals(big)).toBe(true);
    for (const one of [...slow, ...half, ...parts, patient]) one.socket.destroy();
    await ada.call("message.send", { channel: "general", text: "Still here" });
    await ears.until(({ data }) => data.message?.text === "Still here");
    const { count } = await ada.call("message.list", { channel: "general" });
    expect(count).toBe(21);
  }, 20_000);
});
