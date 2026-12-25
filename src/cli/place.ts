/** Where the server of this machine keeps its things and listens: the flags of `serve` and of the commands beside it. */
import { homedir } from "node:os";
import path from "node:path";
import { type Arg, columns, parse, Usage } from "./args";

const DATA = process.platform === "darwin" ? "Library/Application Support/moot" : ".local/share/moot";
const text = (name: string, help: string): Arg => ({ name, shape: { kind: "text" }, many: false, required: false, help });
export const WHERE = [
  text("addr", "Where it listens [env: MOOT_ADDR] [default: 127.0.0.1:8484]"),
  text("data", `Where it keeps everything [env: MOOT_DATA] [default: ~/${DATA}]`),
  text("url", "The address people open, when HTTPS is in front: https://chat.example.com [env: MOOT_URL]"),
];
export type Where = { addr: string; data: string; url: string | undefined };

/** `https://chat.example.com`, without a path: moot is a site of its own. */
function publicUrl(typed: string) {
  let url: URL | undefined;
  try { url = new URL(typed); } catch { /* below */ }
  if (!url || !["http:", "https:"].includes(url.protocol) || !url.host || url.pathname !== "/" || url.search || url.hash || url.username || url.password)
    throw new Usage(`invalid value '${typed}' for '--url <url>': write it like https://chat.example.com`);
  return url.origin;
}
export function whereOf(typed: Record<string, unknown>): Where {
  const given = (name: string, env: string) => (typed[name] as string | undefined) ?? (process.env[env] || undefined);
  const url = given("url", "MOOT_URL");
  return { addr: given("addr", "MOOT_ADDR") ?? "127.0.0.1:8484", data: path.resolve(given("data", "MOOT_DATA") ?? path.join(homedir(), DATA)), url: url && publicUrl(url) };
}
export function addressOf(addr: string) {
  const [, six, host = six, port] = /^(?:\[([0-9a-f:.]+)\]|([^:[\]]+)):(\d{1,5})$/i.exec(addr) ?? [];
  if (host === undefined || Number(port) > 65_535) throw new Usage(`invalid value '${addr}' for '--addr <host:port>': write it like 127.0.0.1:8484`);
  return { hostname: host, port: Number(port) };
}
/** Where a person on this machine opens it. */
export function home({ url, addr }: Pick<Where, "url" | "addr">) {
  const { hostname, port } = addressOf(addr);
  return url ?? `http://${["0.0.0.0", "::"].includes(hostname) ? "localhost" : hostname.includes(":") ? `[${hostname}]` : hostname}:${port}`;
}

/** Reads the flags of a command that runs here. `null`: it was asked for help, and has got it. */
export function read(command: { path: string; about: string; args: Arg[]; example: string }, words: string[]) {
  if (words.some((word) => word === "--help" || word === "-h")) {
    const places = command.args.filter((arg) => arg.place !== undefined), flags = command.args.filter((arg) => arg.place === undefined);
    const names = (all: Arg[]) => all.map((arg): [string, string] => [arg.place !== undefined ? `<${arg.name}>` : arg.shape.kind === "yes" ? `--${arg.name}` : `--${arg.name} <${arg.name === "addr" ? "host:port" : arg.name === "data" ? "folder" : arg.name}>`, arg.help]);
    console.log([command.about, `Usage: moot ${command.path} [OPTIONS]${places.map(({ name }) => ` <${name}>`).join("")}`, ...(places.length ? [`Arguments:\n${columns(names(places))}`] : []),
      `Options:\n${columns([...names(flags), ["-h, --help", "Print help"]])}`, `Example: ${command.example}`].join("\n\n"));
    return null;
  }
  return parse(command, words);
}
