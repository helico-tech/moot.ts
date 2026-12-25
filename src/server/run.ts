/** Runs an operation for whoever asks. HTTP, MCP and the demo all go through here. */
import { type Op, OPS, type Output, type Parsed } from "../api/ops";
import { Mismatch } from "../api/schema";
import type { App } from "./app";
import { callerOf, type Cx, isAdmin, sessionOf, touch } from "./auth";
import { asFail, Fail, forbidden, invalid } from "./fail";
import { handlers } from "./ops";
import { me } from "./store/people";

/** `input` is not checked yet. What made it unreadable is said in its turn: after the sign-in, the limits and the role. */
export async function run<O extends Op>(app: App, cx: Cx, op: O, input: unknown, unread?: Fail): Promise<Output<O>> {
  const row = OPS[op];
  try {
    if (row.who !== "anyone") callerOf(cx);
    app.limits.check(cx, op, input, (id) => app.store.read((tx) => me(tx, id).user.handle));
    if (row.who === "admin" && !isAdmin(callerOf(cx))) throw forbidden("Only an admin can do this.");
    if (row.session) sessionOf(cx);
    if (unread) throw unread;
    let parsed: Parsed<O>;
    try { parsed = row.in.parse(input, "") as Parsed<O>; } catch (error) { throw error instanceof Mismatch ? invalid(error.message) : error; }
    return await handlers[op](app, cx, parsed);
  } catch (error) {
    const fail = asFail(error);
    if (fail.code === "internal") app.log(`${op} failed: ${error instanceof Error ? error.stack : String(error)}`);
    else if (fail.code === "unavailable" && !(error instanceof Fail)) app.log(`${op}: ${String(error)}`);
    throw fail;
  } finally {
    touch(app, cx); // after the handler: the cookie of a new session goes before that of the one they came with
  }
}
