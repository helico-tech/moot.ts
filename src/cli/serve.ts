/** `moot serve`: opens the data folder and answers until it is told to stop. */
import { Database } from "bun:sqlite";
import { chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { App } from "../server/app";
import { Clock } from "../server/clock";
import { fill } from "../server/demo";
import { http } from "../server/http";
import { newSetupLink } from "../server/links";
import { Store } from "../server/store";
import { version } from "../version";
import { Usage } from "./args";
import { addressOf, home, read, WHERE, whereOf } from "./place";

const COMMAND = {
  path: "serve", about: "Runs the server, with the web app inside", example: "moot serve --addr 127.0.0.1:8484",
  args: [...WHERE, { name: "demo", shape: { kind: "yes" as const }, many: false, required: false, help: "Shows a made-up team. Everything is in memory, and gone when it stops" }],
};
/** Only a build for tests lets somebody choose the time and switch the limits off. */
const forTests = typeof MOOT_RELEASE === "undefined" || !MOOT_RELEASE;
/** It promises to be gone within 10 seconds. */
const PATIENCE = 9000;

const log = (line: string) => console.error(line);

/** Makes the folder, and holds it for as long as the process lives: one server per folder. SQLite takes the lock, which the system lets go of when the process dies, however it dies. */
function lock(data: string) {
  const file = path.join(data, "moot.lock");
  try {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    closeSync(openSync(file, "a", 0o600));
    chmodSync(file, 0o600);
    const held = new Database(file, { readwrite: true });
    held.run("PRAGMA journal_mode = MEMORY"); // no second file
    held.run("BEGIN EXCLUSIVE");
    return held;
  } catch (error) {
    if (String((error as { code?: string }).code).startsWith("SQLITE_BUSY")) throw new Error(`Another moot is already using ${data}.`);
    throw new Error(`Cannot use ${data}: ${(error as Error).message}`);
  }
}
function maxUpload() {
  const typed = process.env.MOOT_MAX_UPLOAD;
  if (!typed) return 50_000_000;
  if (!/^\d{1,15}$/.test(typed) || Number(typed) < 1) throw new Usage(`invalid value '${typed}' for MOOT_MAX_UPLOAD: write a number of bytes, like 50000000`);
  return Number(typed);
}

export async function serve(words: string[]): Promise<number> {
  let held: Database | undefined, app: App | undefined, store: Store | undefined, temporary: string | undefined;
  try {
    const typed = read(COMMAND, words);
    if (!typed) return 0;
    const { addr, data, url } = whereOf(typed), demo = typed.demo === true, address = addressOf(addr);
    const testNow = forTests ? process.env.MOOT_TEST_NOW : undefined, clock = new Clock(testNow ? Number(testNow) : undefined);
    if (demo) temporary = mkdtempSync(path.join(tmpdir(), "moot-demo-")); else held = lock(data); // the demo never touches a data folder that the environment names
    store = demo ? Store.inMemory(clock) : Store.open(path.join(data, "moot.db"), clock);
    app = new App({
      store, clock, url, demo, log, maxUpload: maxUpload(), files: demo ? temporary! : path.join(data, "files"), limits: !(forTests && process.env.MOOT_TEST_LIMITS === "off"),
    });
    if (demo) await fill(app);

    // Before the first line on stdout: whoever reads that may send the signal at once.
    const stop = Promise.withResolvers<void>();
    for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => stop.resolve());

    const running = app;
    const server = (() => {
      try { return Bun.serve({ ...address, ...http(running), development: false }); } catch (error) { throw new Error(`Cannot listen on ${addr}: ${(error as Error).message}`); }
    })();
    const listening = `${address.hostname.includes(":") ? `[${address.hostname}]` : address.hostname}:${server.port}`;
    const setup = newSetupLink(store, home({ url, addr: listening }));
    app.webhooks.start();
    log(demo ? `moot ${version}, a demo in memory` : `moot ${version}, data in ${data}`);
    console.log(`Listening on http://${listening}`);
    if (setup) console.log(`Set up moot: ${setup}`);
    if (demo) console.log("Sign in as mia, password demo-team");

    await stop.promise;
    log("Stopping");
    app.stop();
    // Nothing new comes in. Somebody who never finishes a request, or never answers the close of a stream, does not hold up the stop.
    await Promise.race([server.stop(false), Bun.sleep(PATIENCE)]);
    void server.stop(true);
    return 0;
  } catch (error) {
    if (error instanceof Usage) { console.error(`error: ${error.message}\n\nFor more information, try '--help'.`); return 2; }
    console.error(`error: ${(error as Error).message}`);
    return 1;
  } finally {
    store?.close();
    held?.close();
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}
