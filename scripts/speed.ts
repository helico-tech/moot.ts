/**
 * How fast the release is: `bun scripts/speed.ts`. Builds it, and measures it from outside, on an empty folder and on one with 100 000 messages.
 * It ends with 1 past a budget of docs/design/testing.md, section 10. The numbers there are for an Apple silicon laptop that does nothing else.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { cpus, loadavg, tmpdir } from "node:os";
import path from "node:path";
import { hash, secret } from "../src/server/auth";
import { Clock } from "../src/server/clock";
import { Store } from "../src/server/store";
import { addChannel, addMember } from "../src/server/store/channels";
import { addMessage, message } from "../src/server/store/messages";
import { addToken, addUser, nameWorkspace } from "../src/server/store/people";
import { build } from "./build";

const PEOPLE = 30, CHANNELS = 60, MESSAGES = 100_000, STREAMS = 200;
const root = path.resolve(import.meta.dir, ".."), program = path.join(root, "dist/moot"), work = mkdtempSync(path.join(tmpdir(), "moot-speed-"));

type Row = { what: string; measured: string; budget: string; over: boolean };
const rows: Row[] = [];
const add = (what: string, value: number, unit: "ms" | "MB" | "KB", budget?: number, more = "") =>
  rows.push({ what, measured: `${value.toFixed(value < 100 ? 1 : 0)} ${unit}${more}`, budget: budget === undefined ? "" : `${budget} ${unit}`, over: budget !== undefined && value > budget });
const at = (times: number[], part: number) => times.toSorted((a, b) => a - b)[Math.min(times.length - 1, Math.floor(times.length * part))]!;
/** The middle one, and the 99th of 100. The budgets of the page are for the 95th. */
const addTimes = (what: string, times: number[], budget?: number) => add(`${what}, 95th of 100`, at(times, 0.95), "ms", budget, `   (p50 ${at(times, 0.5).toFixed(1)}, p99 ${at(times, 0.99).toFixed(1)})`);
async function times(n: number, work: (i: number) => Promise<unknown>) {
  const all: number[] = [];
  for (let i = 0; i < n; i++) { const from = performance.now(); await work(i); all.push(performance.now() - from); }
  return all;
}

const WORDS = "the rack is in and we can start with the new wheels before noon if somebody brings the spare parts from the harbour workshop today".split(" ");
const line = (i: number) => Array.from({ length: 6 + (i % 23) }, (_, j) => WORDS[(i * 7 + j * (1 + (i % 5))) % WORDS.length]).join(" ") + (i % 997 === 0 ? " derailleur" : "");
/** A team that has been here for three weeks. The tokens of everyone, because a release has its limits. */
function fill(folder: string, messages: number): string[] {
  mkdirSync(folder);
  const clock = new Clock(Date.now() - 21 * 86_400_000), store = Store.open(path.join(folder, "moot.db"), clock), tokens = Array.from({ length: PEOPLE }, () => `moot_${secret()}`);
  store.write((tx) => {
    const people = tokens.map((token, i) => {
      const id = addUser(tx, { kind: "human", handle: `person-${i + 1}`, name: `Person ${i + 1}`, role: i ? "member" : "owner", password: "nobody signs in" });
      addToken(tx, id, "speed", hash(token), id);
      return id;
    });
    for (let i = 0; i < CHANNELS; i++) {
      const id = addChannel(tx, "public", i ? `channel-${i}` : "general", "", people[0]!);
      if (!i) nameWorkspace(tx, "Harbour Bikes", id);
      for (const person of people) if (!i || (person + i) % 3 === 0) addMember(tx, id, person);
    }
  });
  const each = (21 * 86_400_000) / messages;
  for (let done = 0; done < messages; done += 1000) {
    store.write((tx) => {
      for (let i = done; i < Math.min(done + 1000, messages); i++) {
        // Half of it is in #general.
        const channel = i % 2 ? 1 : 1 + ((i / 2) % CHANNELS), id = addMessage(tx, channel, 1 + (i % PEOPLE), line(i), null, null);
        tx.emit("message.created", { message: message(tx, id), thread: null }, { channel }, id);
      }
    });
    clock.advance(each * 1000);
  }
  store.close();
  return tokens;
}

async function serve(folder: string) {
  const from = performance.now(), child = Bun.spawn([program, "serve", "--addr", "127.0.0.1:0", "--data", folder], { env: { HOME: work, PATH: process.env.PATH ?? "" }, stdout: "pipe", stderr: Bun.file(path.join(work, "log")) });
  let out = "";
  for await (const part of child.stdout) { out += new TextDecoder().decode(part); if (out.includes("\n")) break; }
  const url = /on (\S+)/.exec(out)?.[1];
  if (!url) throw new Error(`it did not start: ${await Bun.file(path.join(work, "log")).text()}`);
  await (await fetch(`${url}/healthz`)).text();
  return {
    url, took: performance.now() - from,
    /** Resident, in MB. */
    memory: () => Number(Bun.spawnSync(["ps", "-o", "rss=", "-p", String(child.pid)]).stdout.toString()) / 1024,
    async stop() { child.kill("SIGTERM"); await child.exited; },
  };
}
async function starts(what: string, folder: string, budget: number) {
  const all: number[] = [];
  for (let i = 0; i < 7; i++) { const server = await serve(folder); all.push(server.took); await server.stop(); }
  add(`start to the first answer, ${what}`, at(all, 0.5), "ms", budget);
}

try {
  await build({ out: program });
  Bun.spawnSync([program, "--version"]); // the first time, macOS looks through a new program
  add("moot --version", at(await times(20, async () => { await Bun.spawn([program, "--version"], { stdout: "ignore" }).exited; }), 0.5), "ms");
  const empty = path.join(work, "empty"), large = path.join(work, "large");
  await starts("an empty folder", empty, 300);

  const from = performance.now(), tokens = fill(large, MESSAGES);
  console.log(`${MESSAGES} messages written in ${((performance.now() - from) / 1000).toFixed(1)} s, ${(Bun.file(path.join(large, "moot.db")).size / 1e6).toFixed(0)} MB`);
  await starts(`${MESSAGES} messages`, large, 500);

  const server = await serve(large);
  const call = async (person: number, op: string, input: unknown) => {
    const answer = await fetch(`${server.url}/api/v1/${op}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokens[person % PEOPLE]}` }, body: JSON.stringify(input) });
    if (!answer.ok) throw new Error(`${op}: ${answer.status} ${await answer.text()}`);
    return answer.json() as Promise<any>;
  };
  await Bun.sleep(2000);
  add("memory at rest", server.memory(), "MB");
  for (let i = 0; i < PEOPLE; i++) await call(i, "client.boot", {}); // each token notes its first use
  addTimes("client.boot", await times(200, (i) => call(i, "client.boot", {})), 50);
  addTimes("message.send, on disk", await times(500, (i) => call(i, "message.send", { channel: "general", text: line(i) })), 10);
  addTimes("message.list, the newest 50", await times(200, (i) => call(i, "message.list", { channel: "general" })), 10);
  addTimes("message.list, 50 in the middle", await times(200, (i) => call(i, "message.list", { channel: "general", around: MESSAGES / 2 + i * 10 })), 10);
  addTimes("search.messages, a word in most", await times(200, (i) => call(i, "search.messages", { query: "wheels" })), 50);
  addTimes("search.messages, a rare word", await times(200, (i) => call(i, "search.messages", { query: "derailleur" })), 50);

  // Each holds a stream. The time is from the call to the last one who heard it.
  let waiting = 0, last = Promise.withResolvers<void>();
  const streams = await Promise.all(Array.from({ length: STREAMS }, async (_, i) => {
    const socket = new WebSocket(`${server.url.replace("http", "ws")}/api/v1/events`, { headers: { authorization: `Bearer ${tokens[i % PEOPLE]}` } } as unknown as string[]), ready = Promise.withResolvers<void>();
    socket.onmessage = ({ data }) => { if (String(data).includes('"type":"ping"')) ready.resolve(); else if (String(data).includes("message.created") && --waiting === 0) last.resolve(); };
    socket.onclose = ({ code }) => { ready.reject(new Error(`a stream closed with ${code}`)); };
    await ready.promise;
    return socket;
  }));
  addTimes(`one message to all of ${STREAMS} streams`, await times(200, async (i) => {
    waiting = STREAMS;
    last = Promise.withResolvers();
    await call(i, "message.send", { channel: "general", text: line(i) });
    await last.promise;
  }), 200);
  add(`memory after that, with the ${STREAMS} streams`, server.memory(), "MB", 150);
  for (const socket of streams) { socket.onclose = null; socket.close(); }

  // What a browser fetches before it shows anything: the script and what it imports at once, and the style sheet.
  const page = await (await fetch(server.url)).text(), queue = [...page.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)].map(([, file]) => file!), first = new Set(queue), size = { js: 0, css: 0 };
  for (const file of first) {
    const packed = await (await fetch(server.url + file, { decompress: false } as RequestInit)).bytes();
    size[file.endsWith(".js") ? "js" : "css"] += packed.length;
    if (file.endsWith(".js")) for (const [, name] of new TextDecoder().decode(Bun.gunzipSync(packed)).matchAll(/(?:from|import)\s*"(?:\.|\/assets)\/([^"/]+\.js)"/g)) first.add(`/assets/${name}`);
  }
  add("JavaScript of the first load, gzip", size.js / 1000, "KB", 340);
  add("CSS of the first load, gzip", size.css / 1000, "KB", 20);
  add("the program", Bun.file(program).size / 1e6, "MB"); // the 20 MB of the page are for the Rust one: docs/bun.md
  await server.stop();
} finally { rmSync(work, { recursive: true, force: true }); }

const wide = Math.max(...rows.map(({ what }) => what.length)), middle = Math.max(...rows.map(({ measured }) => measured.length));
console.log(`\n${cpus()[0]!.model}, load ${loadavg()[0]!.toFixed(1)}\n`);
for (const { what, measured, budget, over } of rows) console.log(`${what.padEnd(wide)}  ${measured.padEnd(middle)}  ${budget}${over ? "  OVER" : ""}`);
if (rows.some(({ over }) => over)) process.exitCode = 1;
