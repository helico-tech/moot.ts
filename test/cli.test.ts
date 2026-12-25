/** Runs moot as a person does: testing.md, section 2.7. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import manifest from "../package.json" with { type: "json" };
import type { Input, Op, Output } from "../src/api/ops";

const MOOT = process.env.MOOT_BIN ? [path.resolve(process.env.MOOT_BIN)] : [process.execPath, path.resolve(import.meta.dir, "../src/main.ts")];
const homes: string[] = [];
function newHome() {
  const home = mkdtempSync(path.join(tmpdir(), "moot-cli-"));
  homes.push(home);
  return home;
}
/** None of the settings of whoever runs the tests. */
const envOf = (home: string, more: Record<string, string> = {}) => ({ PATH: process.env.PATH ?? "", HOME: home, XDG_CONFIG_HOME: path.join(home, "config"), MOOT_TEST_LIMITS: "off", ...more });

const textOf = (stream: ReadableStream<Uint8Array>) => new Response(stream).text();
type Done = { code: number; out: string; err: string };
async function moot(home: string, args: string[], stdin = "", env: Record<string, string> = {}): Promise<Done> {
  const child = Bun.spawn([...MOOT, ...args], { env: envOf(home, env), stdin: new Blob([stdin]), stdout: "pipe", stderr: "pipe", timeout: 4000 });
  const [out, err, code] = await Promise.all([textOf(child.stdout), textOf(child.stderr), child.exited]);
  return { code, out, err };
}

/** The lines of a stream, one at a time. */
function lines(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader(), decoder = new TextDecoder();
  let rest = "";
  return async (): Promise<string | undefined> => {
    for (;;) {
      const at = rest.indexOf("\n");
      if (at >= 0) {
        const line = rest.slice(0, at);
        rest = rest.slice(at + 1);
        return line;
      }
      const { value, done } = await reader.read();
      if (done) return undefined;
      rest += decoder.decode(value, { stream: true });
    }
  };
}

const running = new Set<Bun.Subprocess>();
async function serve(home: string, args: string[] = [], addr = "127.0.0.1:0", env: Record<string, string> = {}) {
  const child = Bun.spawn([...MOOT, "serve", "--addr", addr, "--data", path.join(home, "data"), ...args], { env: envOf(home, env), stdout: "pipe", stderr: "pipe" });
  running.add(child);
  const next = lines(child.stdout), log = textOf(child.stderr), first = await next();
  const url = /^Listening on (http:\S+)$/.exec(first ?? "")?.[1];
  if (!url) throw new Error(`${first}\n${await log}`);
  return {
    url, addr: url.slice("http://".length), next,
    async stop() {
      child.kill("SIGTERM");
      const code = await child.exited;
      running.delete(child);
      return { code, log: await log };
    },
  };
}

const PASSWORD = "ten or more";
const tokenOf = (link: string) => link.slice(link.indexOf("#") + 1);
/** Calls an operation as the web app does. */
async function post<O extends Op>(url: string, op: O, input: Input<O>, cookie = "") {
  const res = await fetch(`${url}/api/v1/${op}`, { method: "POST", headers: { "content-type": "application/json", origin: url, cookie }, body: JSON.stringify(input) });
  return { status: res.status, body: (await res.json()) as Output<O> & { error?: { message: string } }, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const setUp = (url: string, link: string) => post(url, "setup.complete", { token: tokenOf(link), workspace_name: "Harbour Bikes", handle: "mia", name: "Mia Larsen", password: PASSWORD });
async function link(server: { next: () => Promise<string | undefined> }) {
  const line = await server.next();
  const found = /^Set up moot: (\S+)$/.exec(line ?? "")?.[1];
  if (!found) throw new Error(`no link: ${line}`);
  return found;
}
/** A server with Mia, its owner, and Ben. */
async function team(home: string) {
  const server = await serve(home), { cookie } = await setUp(server.url, await link(server));
  const invite = await post(server.url, "invite.create", {}, cookie);
  const ben = await post(server.url, "invite.accept", { token: tokenOf(invite.body.url), handle: "ben", name: "Ben Okafor", password: PASSWORD });
  return { server, mia: cookie, ben: ben.cookie, benId: ben.body.user.id as number };
}

let home: string, all: Awaited<ReturnType<typeof team>>;
beforeAll(async () => {
  home = newHome();
  all = await team(home);
  const signedIn = await moot(home, ["login", all.server.url], `mia\n${PASSWORD}\n`);
  if (signedIn.code) throw new Error(signedIn.err);
});
afterAll(async () => {
  await all?.server.stop();
  for (const child of running) child.kill("SIGKILL");
  for (const one of homes) rmSync(one, { recursive: true, force: true });
});

test("version", async () => {
  expect(await moot(home, ["--version"])).toEqual({ code: 0, out: `moot ${manifest.version}\n`, err: "" });
});

test("login_and_send", async () => {
  const config = path.join(home, "config/moot");
  expect(readdirSync(config)).toEqual(["login.json"]);
  expect(statSync(path.join(config, "login.json")).mode & 0o777).toBe(0o600);
  expect(statSync(config).mode & 0o777).toBe(0o700);
  // Its session is gone, its token is there.
  const tokens = await moot(home, ["token", "list", "--json"]);
  expect(JSON.parse(tokens.out).items.map((t: { name: string }) => t.name.startsWith("CLI on "))).toEqual([true]);
  expect(JSON.parse((await moot(home, ["auth", "sessions", "--json"])).out).count).toBe(1);

  const sent = await moot(home, ["send", "general", "The new rack is in."]);
  expect(sent).toMatchObject({ code: 0, err: "" });
  expect(sent.out).toMatch(/^\d+ {2}\d{4}-\d\d-\d\d \d\d:\d\dZ {2}#general {2}@mia {2}The new rack is in\.\n$/);
  expect((await moot(home, ["send", "#general", "-"], "From a file.\nTwo lines.\n")).code).toBe(0);
  const log = await moot(home, ["log", "general"]);
  expect(log.out).toContain("@mia  The new rack is in.\n");
  expect(log.out).toContain("@mia  From a file.\n    Two lines.\n");
  expect((await moot(home, ["find", "new", "rack"])).out).toContain("The new rack is in.");

  const direct = JSON.parse((await moot(home, ["send", "@ben", "Hi Ben", "--json"])).out);
  const edited = await moot(home, ["message", "edit", String(direct.id), "-", "--json"], "Hello Ben");
  expect(JSON.parse(edited.out)).toMatchObject({ id: direct.id, text: "Hello Ben", channel_id: direct.channel_id });
  const channel = await moot(home, ["channel", "show", String(direct.channel_id), "--json"]);
  expect(JSON.parse(channel.out)).toMatchObject({ kind: "dm", member_count: 2 });
});

test("login with a token, and a token goes to its own server only", async () => {
  const other = newHome(), { token } = await Bun.file(path.join(home, "config/moot/login.json")).json();
  expect(await moot(other, ["login", all.server.url, "--token"], `${token}\n`)).toEqual({ code: 0, out: "", err: `Signed in to Harbour Bikes at ${all.server.url} as @mia.\n` });
  expect((await moot(other, ["channels"])).code).toBe(0);
  const elsewhere = await moot(other, ["channels", "--server", "http://127.0.0.1:1"]);
  expect(elsewhere).toEqual({ code: 3, out: "", err: "You are not signed in at http://127.0.0.1:1. Run: moot login http://127.0.0.1:1\n" });

  const wrong = newHome();
  expect((await moot(wrong, ["login", all.server.url, "--token"], "moot_not-a-real-token\n")).code).toBe(3);
  expect((await moot(wrong, ["login", all.server.url], "mia\nnot the password\n")).code).toBe(3);
  expect(existsSync(path.join(wrong, "config"))).toBe(false);
});

test("output", async () => {
  const people = await moot(home, ["user", "list"]);
  expect(people.err).toBe("");
  expect(people.out).toMatch(/^ID +HANDLE +NAME .*\n\d+ +@mia +Mia Larsen +owner/);
  const compact = await moot(home, ["--json", "user", "list", "--limit", "1"]);
  expect(compact.err).toBe("");
  expect(compact.out.split("\n")).toHaveLength(2);
  const { items, ...envelope } = JSON.parse(compact.out);
  expect(items).toHaveLength(1);
  expect(envelope).toEqual({ count: 1, limit: 1, truncated: true, next_cursor: expect.any(String) });
  // What is about the answer, and not in it, goes to stderr.
  const cut = await moot(home, ["user", "list", "--limit", "1"]);
  expect(cut.err).toStartWith("There is more: --cursor ");
  expect([people, compact, cut].every(({ out, err }) => !(out + err).includes("\u001b"))).toBe(true);
  // The flag for the server may come first, and one thing is a line for each field.
  const info = await moot(newHome(), ["--server", all.server.url, "server", "info"]);
  expect(info).toEqual({ code: 0, err: "", out: `name          Harbour Bikes\nversion       ${manifest.version}\nneeds_setup   no\nmin_password  10\n` });
});

test("exit_codes", async () => {
  const proxy = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("<html/>", { status: 502 }) });
  const nobody = newHome(), at = `http://127.0.0.1:${proxy.port}`;
  await moot(home, ["channel", "create", "plans"]);
  try {
    for (const [who, args, exit, code, status, part] of [
      [nobody, ["server", "info", "--nmae"], 2, "invalid", null, "unexpected argument '--nmae' found"],
      [nobody, ["server", "nothing"], 2, "invalid", null, "unrecognized subcommand 'nothing'"],
      [nobody, ["server", "info", "--server", "chat.example.com"], 2, "invalid", null, "write it like https://chat.example.com"],
      [nobody, ["server", "--server", at], 2, "invalid", null, "requires a subcommand"],
      [nobody, ["channels"], 3, "unauthorized", null, "You are not signed in at http://127.0.0.1:8484."],
      [nobody, ["server", "info", "--server", "http://127.0.0.1:1"], 6, "unavailable", null, "Can’t reach moot at http://127.0.0.1:1: connection refused."],
      [nobody, ["server", "info", "--server", at], 6, "unavailable", null, "is not moot (status 502 Bad Gateway)"],
      [home, ["message", "list", "--channel", "general", "--limit", "0"], 2, "invalid", 400, ""],
      [home, ["invite", "create"], 3, "forbidden", 403, "Sign in with a browser to do this."],
      [home, ["log", "nothing-here"], 4, "not_found", 404, ""],
      [home, ["channel", "create", "plans"], 5, "conflict", 409, "There is already a channel called #plans."],
    ] as [string, string[], number, string, number | null, string][]) {
      const people = await moot(who, args);
      expect([args, people.code, people.out]).toEqual([args, exit, ""]);
      expect(people.err).toContain(part);
      const program = await moot(who, [...args, "--json"]);
      expect([args, program.code, program.out, program.err.split("\n").length]).toEqual([args, exit, "", 2]);
      const { error } = JSON.parse(program.err);
      expect(error).toEqual({ code, message: expect.stringContaining(part), field: error.field, status, retryable: exit === 6 });
    }
  } finally { await proxy.stop(true); }
});

test("closed_pipe", async () => {
  for (let i = 0; i < 3; i++) await moot(home, ["send", "general", "x".repeat(7000)]);
  const child = Bun.spawn(["bash", "-c", '"$@" | head -c 1 > /dev/null; echo "${PIPESTATUS[0]}"', "-", ...MOOT, "log", "general", "--json"], { env: envOf(home), stdout: "pipe", stderr: "pipe" });
  expect([await textOf(child.stdout), await textOf(child.stderr)]).toEqual(["0\n", ""]);
});

test("watch", async () => {
  const own = newHome(), { server, ben, benId } = await team(own);
  await moot(own, ["login", server.url], `mia\n${PASSWORD}\n`);
  const start = (...args: string[]) => {
    const child = Bun.spawn([...MOOT, "watch", ...args], { env: envOf(own), stdout: "pipe", stderr: "pipe" });
    running.add(child);
    return { child, next: lines(child.stdout), note: lines(child.stderr) };
  };
  const every = start(), mentions = start("--mentions");
  const say = async (url: string, text: string) => (await post(url, "message.send", { channel: "general", text }, ben)).body.id as number;
  // Until both are on the stream: what is said before that is not theirs to print.
  await Bun.sleep(1500);

  const plain = await say(server.url, "Good morning"), forMia = await say(server.url, "@mia look");
  const seen: { type: string; seq: number; data: { message: { id: number; user_id: number } } }[] = [];
  const created = async () => {
    for (;;) {
      const event = JSON.parse((await every.next())!);
      seen.push(event);
      if (event.type === "message.created") return event.data.message.id as number;
    }
  };
  expect([await created(), await created()]).toEqual([plain, forMia]);
  expect(JSON.parse((await mentions.next())!).data.message).toMatchObject({ id: forMia, user_id: benId });

  expect((await server.stop()).code).toBe(0);
  expect(await every.note()).toBe("The connection is lost. Trying again.");
  const again = await serve(own, [], server.addr);
  const missed = await say(again.url, "@mia while you were away");
  expect(await created()).toBe(missed);
  expect(JSON.parse((await mentions.next())!).data.message.id).toBe(missed);
  const later = await say(again.url, "And after");
  expect(await created()).toBe(later);
  expect(new Set(seen.map((e) => e.seq)).size).toBe(seen.length);

  // Its token ends.
  const [token] = JSON.parse((await moot(own, ["token", "list", "--json"])).out).items;
  await moot(own, ["token", "revoke", String(token.id)]);
  expect([await every.child.exited, await mentions.child.exited]).toEqual([3, 3]);
  running.delete(every.child);
  running.delete(mentions.child);
  await again.stop();
}, 30_000);

test("setup_link", async () => {
  const own = newHome(), data = path.join(own, "data"), folder = ["--data", data];
  const none = await moot(own, ["setup-link", ...folder]);
  expect([none.code, none.out]).toEqual([4, ""]);
  expect(none.err).toEndWith(`There is no moot in ${data}. Is the server using another one? Pass --data.\n`);
  expect(existsSync(data)).toBe(false);

  const server = await serve(own), first = await link(server);
  expect(first).toStartWith(`${server.url}/setup#`);
  for (const [env, begin] of [
    [{ MOOT_ADDR: "0.0.0.0:80" }, "http://localhost:80/setup#"], [{ MOOT_URL: "https://chat.example.com" }, "https://chat.example.com/setup#"],
  ] as const) expect((await moot(own, ["setup-link", ...folder], "", env)).out).toStartWith(begin);
  const last = await moot(own, ["setup-link", ...folder]);
  expect([last.code, last.err, last.out.split("\n").length]).toEqual([0, "", 2]);
  const old = await setUp(server.url, first);
  expect([old.status, old.body.error?.message]).toEqual([404, "This setup link doesn’t work."]);
  expect((await setUp(server.url, last.out.trim())).status).toBe(200);
  const done = await moot(own, ["setup-link", ...folder]);
  expect([done.code, done.out]).toEqual([5, ""]);
  expect(done.err).toEndWith("moot is already set up.\n");
  const { code, log } = await server.stop();
  expect(code).toBe(0);
  expect(log).not.toContain(tokenOf(first));
});

test("reset_link", async () => {
  const made = await moot(home, ["reset-link", "ben", "--data", path.join(home, "data"), "--url", all.server.url]);
  expect([made.code, made.err]).toEqual([0, ""]);
  expect(made.out).toStartWith(`${all.server.url}/reset#`);
  const reset = await post(all.server.url, "auth.reset_password", { token: tokenOf(made.out.trim()), password: "another ten or more" });
  expect([reset.status, reset.body]).toEqual([200, { handle: "ben" }]);
  expect((await post(all.server.url, "auth.login", { handle: "ben", password: "another ten or more" })).status).toBe(200);
  expect((await moot(home, ["reset-link", "nobody", "--data", path.join(home, "data")])).code).toBe(4);
});

test("backup", async () => {
  const own = newHome(), { server, mia } = await team(own), copy = path.join(own, "copy");
  const bytes = new TextEncoder().encode("a file");
  const file = await fetch(`${server.url}/api/v1/files?name=notes.txt`, { method: "POST", headers: { origin: server.url, cookie: mia, "content-type": "text/plain" }, body: bytes });
  const { id } = (await file.json()) as { id: number };
  const before = (await post(server.url, "client.boot", {}, mia)).body.seq as number;
  await post(server.url, "message.send", { channel: "general", text: "With a file", files: [id] }, mia);
  const sent: string[] = [];
  let going = true;
  const busy = (async () => {
    for (let i = 0; going; i++) {
      const { status } = await post(server.url, "message.send", { channel: "general", text: `Message ${i}` }, mia);
      if (status === 200) sent.push(`Message ${i}`);
    }
  })();
  while (sent.length < 5) await Bun.sleep(5);
  const known = [...sent];
  const made = await moot(own, ["backup", copy, "--data", path.join(own, "data")]);
  going = false;
  await busy;
  expect(made.code).toBe(0);
  expect(made.out).toContain(copy);
  expect(existsSync(`${copy}.part`)).toBe(false);
  expect((await moot(own, ["backup", copy, "--data", path.join(own, "data")])).code).not.toBe(0);
  await server.stop();

  const other = Bun.spawn([...MOOT, "serve", "--addr", "127.0.0.1:0", "--data", copy], { env: envOf(own), stdout: "pipe", stderr: "ignore" });
  running.add(other);
  const url = /(http:\S+)/.exec((await lines(other.stdout)()) ?? "")![1]!;
  const { body } = await post(url, "message.list", { channel: "general", limit: 200 }, mia);
  const texts = body.items.map((m) => m.text);
  for (const text of known) expect(texts).toContain(text);
  const kept = body.items.find((m) => m.files.length)!.files[0]!;
  expect(await (await fetch(url + kept.url, { headers: { cookie: mia } })).text()).toBe("a file");
  expect((await post(url, "event.list", { since: before }, mia)).body.reset).toBe(true);
  other.kill("SIGTERM");
  expect(await other.exited).toBe(0);
  running.delete(other);
}, 30_000);

test("one_server_per_folder", async () => {
  const data = path.join(home, "data"), second = await moot(home, ["serve", "--addr", "127.0.0.1:0", "--data", data]);
  expect([second.code, second.out]).toEqual([1, ""]);
  expect(second.err).toEndWith(`Another moot is already using ${data}.\n`);
  expect(statSync(data).mode & 0o777).toBe(0o700);
  const taken = await moot(home, ["serve", "--addr", all.server.addr, "--data", path.join(home, "other")]);
  expect(taken.code).toBe(1);
  expect(taken.err).toContain(`Cannot listen on ${all.server.addr}: `);
  const wrong = await moot(home, ["serve", "--addr", "127.0.0.1:0", "--url", "chat.example.com"]);
  expect(wrong.code).toBe(2);
  expect(wrong.err).toContain("write it like https://chat.example.com");
});
