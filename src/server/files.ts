/** Uploaded bytes: `files/<first two of sha256>/<sha256>`. contract.md, section 7. */
import { CryptoHasher } from "bun";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import path from "node:path";
import type { File } from "../api/types";
import type { App } from "./app";
import { asFail, Fail, invalid } from "./fail";
import { addFile, fileOf, type FileRow, isNamed } from "./store/files";
import { fileName } from "./text";

/** The types that are shown in place. A client cannot claim one: the bytes have to say it. */
const SHOWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "video/mp4", "video/quicktime", "audio/mp4", "video/webm", "audio/mpeg", "audio/ogg", "audio/wav", "application/pdf"]);
function sniff(head: Uint8Array) {
  const text = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to)), hex = Buffer.from(head.subarray(0, 8)).toString("hex");
  if (hex === "89504e470d0a1a0a") return "image/png";
  if (hex.startsWith("ffd8ff")) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(text(0, 6))) return "image/gif";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WAVE") return "audio/wav";
  if (text(4, 8) === "ftyp") {
    const brand = text(8, 12);
    if (brand === "avif") return "image/avif";
    if (brand === "qt  ") return "video/quicktime";
    if (brand === "M4A ") return "audio/mp4";
    if (["isom", "iso2", "mp41", "mp42", "avc1", "M4V "].includes(brand)) return "video/mp4";
  }
  if (hex.startsWith("1a45dfa3")) return "video/webm";
  if (text(0, 3) === "ID3" || ["fffb", "fff3", "fff2"].includes(hex.slice(0, 4))) return "audio/mpeg";
  if (text(0, 4) === "OggS") return "audio/ogg";
  if (text(0, 5) === "%PDF-") return "application/pdf";
}
export function typeOf(head: Uint8Array, said: string | null) {
  const claimed = said?.split(";")[0]!.trim().toLowerCase() ?? "";
  return sniff(head) ?? (/^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/.test(claimed) && !SHOWN.has(claimed) && claimed !== "text/html" ? claimed : "application/octet-stream");
}
export const megabytes = (bytes: number) => `${Number((bytes / 1e6).toFixed(1))} MB`;

/** A slow line may take as long as it needs, as long as something comes. */
const STILL = 30_000;
function inTime<T>(work: Promise<T>) {
  const late = Promise.withResolvers<never>(), timer = setTimeout(() => late.reject(new Error("nothing came")), STILL);
  return Promise.race([work, late.promise]).finally(() => clearTimeout(timer));
}

export class Files {
  readonly #app: App;
  readonly dir: string;
  constructor(app: App, dir: string) {
    this.#app = app;
    this.dir = dir;
    mkdirSync(path.join(dir, "tmp"), { recursive: true, mode: 0o700 });
    for (const folder of [dir, path.join(dir, "tmp")]) chmodSync(folder, 0o700);
  }
  pathOf(sha256: string) { return path.join(this.dir, sha256.slice(0, 2), sha256); }

  /** Streams it to disk. What breaks off leaves nothing. */
  async take(user: number, body: ReadableStream<Uint8Array> | null, { name: given, type, length, width, height }: { name: string | null; type: string | null; length: number; width?: number; height?: number }): Promise<File> {
    if (!given) throw invalid("Say what the file is called: ?name=plan.pdf").at("name");
    const name = fileName(given), most = this.#app.maxUpload, tooBig = () => new Fail("too_large", `${name} is too big. The limit is ${megabytes(most)}.`);
    if (length > most) throw tooBig();
    if (!body) throw invalid("The file is empty.");
    const part = path.join(this.dir, "tmp", crypto.randomUUID()), sum = new CryptoHasher("sha256"), head = new Uint8Array(16);
    let size = 0, to: FileHandle | undefined;
    try {
      to = await open(part, "wx", 0o600);
      const reader = body.getReader();
      for (;;) {
        const { done, value } = await inTime(reader.read()).catch(() => { void reader.cancel().catch(() => {}); throw invalid("The request broke off."); });
        if (done) break;
        if (size < head.length) head.set(value.subarray(0, head.length - size), size);
        size += value.length;
        if (size > most) { void reader.cancel().catch(() => {}); throw tooBig(); }
        sum.update(value);
        for (let at = 0; at < value.length;) at += (await to.write(value, at)).bytesWritten;
      }
      if (!size) throw invalid("The file is empty.");
      if (length > 0 && size < length) throw invalid("The request broke off.");
      await to.sync();
      await to.close();
      to = undefined;
      return this.#keep(part, { user_id: user, name, type: typeOf(head.subarray(0, size), type), size, sha256: sum.digest("hex"), width: width ?? null, height: height ?? null });
    } catch (error) {
      await to?.close().catch(() => {});
      rmSync(part, { force: true });
      throw error;
    }
  }
  /** Into its place, and the row. Nothing can come between: nothing here waits. */
  #keep(part: string, row: Omit<FileRow, "id" | "message_id" | "created_at">): File {
    const place = this.pathOf(row.sha256);
    mkdirSync(path.dirname(place), { recursive: true, mode: 0o700 });
    renameSync(part, place);
    try {
      return fileOf(this.#app.store.write((tx) => addFile(tx, { ...row, ...(/^image\//.test(row.type) ? {} : { width: null, height: null }) })));
    } catch (error) { this.drop([row.sha256]); throw error; }
  }
  /** For the demo: bytes that are there already, of any size. It does not wait for the disk, because the rows are only in memory. */
  add(user_id: number, name: string, bytes: Uint8Array, { type = null, width = null, height = null }: { type?: string | null; width?: number | null; height?: number | null } = {}) {
    const part = path.join(this.dir, "tmp", crypto.randomUUID());
    writeFileSync(part, bytes, { mode: 0o600 });
    return this.#keep(part, { user_id, name, type: typeOf(bytes.subarray(0, 16), type), size: bytes.length, sha256: new CryptoHasher("sha256").update(bytes).digest("hex"), width, height });
  }
  /** After a commit: the bytes that no row names any more. */
  drop(all: string[]) {
    for (const sha256 of new Set(all)) {
      try { if (!this.#app.store.read((tx) => isNamed(tx, sha256))) rmSync(this.pathOf(sha256), { force: true }); }
      catch (error) { this.#app.log(`Cannot remove a file: ${asFail(error).message}`); } // the clean-up tries again
    }
  }
  /** What a crash left. */
  sweep() {
    const old = Date.now() - 3_600_000;
    for (const { name: folder } of readdirSync(this.dir, { withFileTypes: true }).filter((one) => one.isDirectory())) { // macOS leaves files of its own here
      for (const name of readdirSync(path.join(this.dir, folder))) {
        const file = path.join(this.dir, folder, name);
        if ((statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > old) continue;
        if (folder === "tmp") rmSync(file, { force: true }); else this.drop([name]);
      }
    }
  }

  /** The bytes, for whoever may have them. */
  answer(file: FileRow, headers: Headers): Response {
    const place = this.pathOf(file.sha256), shown = SHOWN.has(file.type), tag = `"${file.sha256}"`;
    if (!existsSync(place)) throw new Fail("not_found", "This file doesn’t exist.");
    const ascii = file.name.replace(/[^\x20-\x7e]|["\\]/gu, "_"), utf8 = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    const base: Record<string, string> = {
      "content-type": shown ? file.type : "application/octet-stream",
      "content-disposition": `${shown ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${utf8}`,
      "content-security-policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      "cross-origin-resource-policy": "same-origin", "cache-control": "private, no-cache", etag: tag, "accept-ranges": "bytes",
    };
    if (headers.get("if-none-match")?.split(",").some((one) => one.trim().replace(/^W\//, "") === tag)) return new Response(null, { status: 304, headers: base });
    const range = headers.get("range");
    if (range !== null && !range.includes(",")) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim()), [, a = "", b = ""] = match ?? [];
      const from = a ? Number(a) : Math.max(0, file.size - Number(b)), to = a && b ? Math.min(Number(b), file.size - 1) : file.size - 1;
      if (!match || (!a && !Number(b)) || from > to || from >= file.size) return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${file.size}` } });
      return new Response(Bun.file(place).slice(from, to + 1).stream(), { status: 206, headers: { ...base, "content-range": `bytes ${from}-${to}/${file.size}`, "content-length": String(to + 1 - from) } });
    }
    return new Response(Bun.file(place).stream(), { headers: { ...base, "content-length": String(file.size) } });
  }
}
