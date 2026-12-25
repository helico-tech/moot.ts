/** `moot login`: signs in once, and keeps the address and a token in the person's config folder. */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import path from "node:path";
import { ask, Failure, type Who } from "./client";
import { compact, line, print, say } from "./output";

export interface Login { server: string; token: string }

function file() {
  const { XDG_CONFIG_HOME: xdg, HOME: home = homedir() } = process.env;
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(home, process.platform === "darwin" ? "Library/Application Support" : ".config");
  return path.join(base, "moot/login.json");
}

export function storedLogin(): Login | undefined {
  let text: string;
  try { text = readFileSync(file(), "utf8"); } catch { return undefined; }
  try {
    const { server, token } = JSON.parse(text) as Partial<Login>;
    if (typeof server === "string" && typeof token === "string") return { server, token };
  } catch { /* the same as a file with something else in it */ }
  throw new Failure("invalid", `${file()} cannot be read. Sign in again with moot login <url>.`);
}

function keep(login: Login) {
  const to = file(), part = `${to}.${process.pid}`;
  try {
    mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    writeFileSync(part, `${JSON.stringify(login, null, 2)}\n`, { mode: 0o600 });
    chmodSync(part, 0o600); // also one that was there
    renameSync(part, to);
  } catch (e) { throw new Failure("internal", `Cannot write ${to}: ${(e as Error).message}`); }
}

const KEYS = { enter: "\r", line: "\n", back: "\u007f", backspace: "\b", stop: "\u0003", end: "\u0004" };
/** Reads stdin line by line, without showing it when asked so. */
class Asker {
  readonly #from = Bun.stdin.stream().getReader();
  readonly #decoder = new TextDecoder();
  #rest = "";

  async line(question: string, hidden: boolean): Promise<string> {
    const terminal = process.stdin.isTTY;
    if (terminal) process.stderr.write(question);
    if (terminal && hidden) process.stdin.setRawMode(true);
    try {
      let typed: string[] = [];
      for (;;) {
        const chars = [...this.#rest];
        for (const [i, c] of chars.entries()) {
          if (c === KEYS.line || (terminal && (c === KEYS.enter || c === KEYS.end))) {
            this.#rest = chars.slice(i + 1).join("");
            return typed.join("").replace(/\r$/, "");
          }
          if (terminal && c === KEYS.stop) {
            process.stdin.setRawMode(false);
            process.exit(130); // as when Ctrl+C had ended it: nothing is open yet
          }
          if (terminal && (c === KEYS.back || c === KEYS.backspace)) typed = typed.slice(0, -1);
          else typed.push(c);
        }
        this.#rest = "";
        const { value, done } = await this.#from.read();
        if (done) return typed.join("").replace(/\r$/, "");
        this.#rest = this.#decoder.decode(value, { stream: true });
      }
    } finally {
      if (terminal && hidden) { process.stdin.setRawMode(false); process.stderr.write("\n"); }
    }
  }
  async close() { await this.#from.cancel(); }
}

/** With a password: signs in as a browser does, makes a token, and signs out again. */
async function newToken(server: string, handle: string, password: string) {
  const origin = { origin: server };
  const { cookies } = await ask({ server, headers: origin }, "auth.login", { handle, password });
  const me: Who = { server, headers: { ...origin, cookie: cookies.map((c) => c.split(";")[0]).join("; ") } };
  try {
    return (await ask(me, "token.create", { name: `CLI on ${hostname() || "a computer"}`.slice(0, 80) })).answer.secret;
  } finally {
    // The session would end by itself too. What `token.create` said is what counts.
    await ask(me, "auth.logout", {}).catch(() => {});
  }
}

export async function login(server: string, withToken: boolean, asJson: boolean) {
  const asker = new Asker();
  let token: string;
  try {
    if (withToken) token = (await asker.line("Token: ", true)).trim();
    else {
      const handle = (await asker.line("Handle: ", false)).trim();
      token = await newToken(server, handle, await asker.line("Password: ", true));
    }
  } finally { await asker.close(); }
  // Anything else would not go into a header.
  if (!/^[\x21-\x7e]+$/.test(token)) throw new Failure("invalid", "That is no access token. Make one in Settings, Access tokens.");
  const { answer: boot } = await ask({ server, headers: { authorization: `Bearer ${token}` } }, "client.boot", {});
  keep({ server, token });
  const { handle } = boot.me.user;
  if (asJson) print(compact({ server, handle, workspace: boot.workspace.name }));
  else say(line(`Signed in to ${boot.workspace.name} at ${server} as @${handle}.`));
}
