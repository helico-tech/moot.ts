/** `moot watch`: one JSON line for each event. The rules for a client are in contract.md, section 5. */
import type { Event } from "../api/types";
import { ask, Failure, type Who } from "./client";
import { compact, print, say } from "./output";

const SILENCE = 35_000, LIVED = 30_000;
/** How long to wait before try `n`, from 0: 1, 2, 4, 8, 16, then 30 seconds, each times 0.5 to 1. */
export const backoff = (n: number, random = Math.random()) => Math.min(30, 2 ** n) * 1000 * (0.5 + random / 2);

type End = { code: number; reason: string };
/** One connection, until it ends. */
function follow({ server, headers }: Who, since: number, heard: (event: Event) => void) {
  return new Promise<End>((resolve) => {
    // Bun takes headers here; the types are those of a browser, which does not.
    const socket = new WebSocket(`${server.replace(/^http/, "ws")}/api/v1/events?since=${since}`, { headers } as unknown as string[]);
    let quiet: Timer;
    const end = (why: End) => { clearTimeout(quiet); resolve(why); };
    const listen = () => {
      clearTimeout(quiet);
      quiet = setTimeout(() => { end({ code: 1006, reason: "silence" }); socket.close(); }, SILENCE);
    };
    listen();
    socket.onmessage = ({ data }) => { listen(); heard(JSON.parse(String(data)) as Event); };
    socket.onclose = ({ code, reason }) => end({ code, reason });
    socket.onerror = () => {}; // a close follows
  });
}

export async function watch(who: Who, onlyMentions: boolean): Promise<never> {
  const boot = async () => (await ask(who, "client.boot", {})).answer;
  const first = await boot(), me = first.me.user.id;
  let seq = first.seq, tries = 0, lost = false;
  const heard = (event: Event) => {
    if (lost && event.type === "ping") { lost = false; say("Connected again."); }
    if (typeof event.seq !== "number" || event.seq <= seq) return;
    seq = event.seq;
    if (event.type === "ping") return;
    if (!onlyMentions || (event.type === "message.created" && event.data.message.notifies.includes(me))) print(compact(event));
  };
  for (;;) {
    const start = performance.now();
    const end = await follow(who, seq, heard);
    if (end.code === 4401) {
      throw new Failure("unauthorized", end.reason === "deactivated" ? "Your account was deactivated." : "Your access token no longer works. Sign in again with moot login.");
    }
    if (performance.now() - start >= LIVED) tries = 0;
    if (!lost && end.code !== 1000 && end.code !== 4400) { lost = true; say("The connection is lost. Trying again."); }
    for (;;) {
      await Bun.sleep(end.code === 4429 ? 30_000 : backoff(tries++));
      if (end.code !== 1000 && end.code !== 4400) break;
      try {
        seq = (await boot()).seq;
        say("The server started its events over. Some may be missing here.");
        break;
      } catch (e) {
        if (!(e instanceof Failure) || !e.retryable) throw e;
      }
    }
  }
}
