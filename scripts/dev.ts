/** The server on :8585 with demo data. After a change it builds again, in under a second, and starts anew. */
import { watch } from "node:fs";
import path from "node:path";
import { build } from "./build";

const root = path.resolve(import.meta.dir, ".."), OUT = "dist/moot-dev", addr = process.env.MOOT_ADDR ?? "127.0.0.1:8585";
const args = process.argv.slice(2);
let server: Bun.Subprocess | undefined, busy = false, again = false, timer: Timer | undefined;

async function start() {
  if (busy) { again = true; return; }
  busy = true;
  try {
    await build({ test: true, out: OUT });
    server?.kill("SIGTERM");
    await server?.exited;
    // With `--data <folder>` it keeps what you write.
    server = Bun.spawn([path.join(root, OUT), "serve", "--addr", addr, ...(args.length ? args : ["--demo"])], { stdio: ["ignore", "inherit", "inherit"] });
  } catch (error) { console.error(error instanceof AggregateError ? error.errors.map(String).join("\n") : error); } // the old one goes on
  finally { busy = false; if (again) { again = false; void start(); } }
}
for (const folder of ["src", "web"]) watch(path.join(root, folder), { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(start, 200); });
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, async () => { server?.kill("SIGTERM"); await server?.exited; process.exit(0); });
await start();
