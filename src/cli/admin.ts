/** What whoever runs the server does on its own machine, beside a running server: links and backups. */
import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { ERRORS } from "../api/types";
import { Clock } from "../server/clock";
import { conflict, Fail, notFound } from "../server/fail";
import { megabytes } from "../server/files";
import { newResetLink, newSetupLink } from "../server/links";
import { Store } from "../server/store";
import { totals } from "../server/store/events";
import { allBytes } from "../server/store/files";
import { type Command, Usage } from "./args";
import { home, read, WHERE, whereOf, type Where } from "./place";

const place = (name: string, help: string) => ({ name, shape: { kind: "text" as const }, many: false, required: true, place: 0, help });
const DATA = WHERE.filter(({ name }) => name === "data");

/** Runs beside the server, or without one. */
function command(about: Command, work: (store: Store, where: Where, typed: Record<string, unknown>) => void) {
  return async (words: string[]): Promise<number> => {
    let store: Store | undefined;
    try {
      const typed = read(about, words);
      if (!typed) return 0;
      const where = whereOf(typed), file = path.join(where.data, "moot.db");
      if (!existsSync(file)) throw notFound(`There is no moot in ${where.data}. Is the server using another one? Pass --data.`);
      store = Store.beside(file, new Clock());
      work(store, where, typed);
      return 0;
    } catch (error) {
      const usage = error instanceof Usage;
      console.error(`error: ${(error as Error).message}${usage ? "\n\nFor more information, try '--help'." : ""}`);
      return usage ? 2 : error instanceof Fail ? ERRORS[error.code].exit : 1;
    } finally { store?.close(); }
  };
}

export const setupLink = command(
  { path: "setup-link", about: "Makes a new link to set moot up with. Earlier ones stop working", args: WHERE, example: "moot setup-link" },
  (store, where) => {
    const link = newSetupLink(store, home(where));
    if (!link) throw conflict("moot is already set up.");
    console.log(link);
  });
export const resetLink = command(
  { path: "reset-link", about: "Makes a link with which someone sets a new password. It works once, for a day", args: [place("handle", "Whose password: mia"), ...WHERE], example: "moot reset-link mia" },
  (store, where, typed) => console.log(newResetLink(store, home(where), String(typed.handle))));

/** release.md, section 8, "Backup". A folder without `.part` is a whole one. */
export const backup = command(
  { path: "backup", about: "Copies everything into a new folder, also while the server runs", args: [place("folder", "Where to. It must not be there yet"), ...DATA], example: "moot backup ~/backups/moot-2026-12-30" },
  (store, { data }, typed) => {
    const to = path.resolve(String(typed.folder)), part = `${to}.part`;
    for (const folder of [to, part]) if (existsSync(folder)) throw conflict(`${folder} is already there. Name a new folder.`);
    mkdirSync(path.dirname(to), { recursive: true });
    mkdirSync(part, { mode: 0o700 });
    chmodSync(part, 0o700);
    try {
      store.copyTo(path.join(part, "moot.db"));
      const copy = Store.beside(path.join(part, "moot.db"), new Clock());
      let size = 0, missing = 0, messages, files;
      try {
        ({ messages, files } = copy.read(totals));
        for (const { sha256 } of copy.read(allBytes)) {
          const folder = path.join(part, "files", sha256.slice(0, 2)), file = path.join(folder, sha256);
          mkdirSync(folder, { recursive: true, mode: 0o700 });
          try { copyFileSync(path.join(data, "files", sha256.slice(0, 2), sha256), file); } catch (error) {
            if ((error as { code?: string }).code !== "ENOENT") throw error;
            missing++; // deleted since
            continue;
          }
          chmodSync(file, 0o600);
          size += statSync(file).size;
        }
      } finally { copy.close(); }
      size += statSync(path.join(part, "moot.db")).size;
      renameSync(part, to);
      console.log(`${to}: ${messages} ${messages === 1 ? "message" : "messages"}, ${files} ${files === 1 ? "file" : "files"}, ${megabytes(size)}`);
      if (missing) console.error(`${missing} ${missing === 1 ? "file was" : "files were"} deleted meanwhile and left out.`);
    } catch (error) {
      rmSync(part, { recursive: true, force: true });
      throw error;
    }
  });
