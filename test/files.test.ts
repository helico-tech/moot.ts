/** Uploads, downloads, and file.*: contract.md, section 7. */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import path from "node:path";
import type { File } from "../src/api/types";
import { type Client, heard, NOW, TestServer, types } from "./server";

const start = async (options: Parameters<typeof TestServer.start>[0] = {}) => {
  const server = await TestServer.start(options), ada = server.person("ada"), ben = server.person("ben"), cara = server.person("cara");
  return { server, ada, ben, cara, [Symbol.asyncDispose]: () => server.stop() };
};
type Team = Awaited<ReturnType<typeof start>>;
const PNG = "89504e470d0a1a0a", bytes = (hex: string) => Buffer.from(hex, "hex"), sha = (body: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(body).digest("hex");
const upload = async (who: Client, name: string, body: string | Uint8Array<ArrayBuffer>, more: { type?: string; query?: string } = {}): Promise<File> => {
  const answer = await who.upload(name, body, more);
  if (answer.status !== 200) throw new Error(`${answer.status} ${await answer.text()}`);
  return answer.json() as Promise<File>;
};
const get = (who: Client, { url }: Pick<File, "url">, headers: Record<string, string> = {}, method = "GET") => who.fetch(url, { headers, method });
const failed = async (answer: Response | Promise<Response>) => { const { status, headers, ...rest } = await answer, { error } = (await (await answer).json()) as { error: object }; void rest; return { status, type: headers.get("content-type"), ...error }; };
const send = (who: Client, channel: string | number, files: number[], text = "") => who.call("message.send", { channel, text, files });
/** The names of the files on disk: the parts, and the whole ones. */
const onDisk = ({ server: { app: { files: { dir } } } }: Team) => ({ tmp: readdirSync(path.join(dir, "tmp")), kept: readdirSync(dir).filter((name) => name !== "tmp").flatMap((folder) => readdirSync(path.join(dir, folder))).sort() });
const until = async (fits: () => boolean) => { for (const end = performance.now() + 3000; !fits();) { if (performance.now() > end) throw new Error("it did not happen"); await Bun.sleep(2); } };
/** Speaks HTTP by hand: the head, then what `more` writes. */
function raw({ server, ada }: Team, head: string[], more: (socket: ReturnType<typeof connect>) => void) {
  const done = Promise.withResolvers<string>(), { hostname, port } = new URL(server.url), socket = connect(Number(port), hostname);
  let heard = "";
  socket.on("data", (part) => { heard += part; });
  socket.on("close", () => done.resolve(heard));
  socket.on("error", () => {});
  socket.write(`${[...head, `Host: ${hostname}:${port}`, `Origin: ${server.url}`, `Cookie: ${ada.headers.cookie}`].join("\r\n")}\r\n\r\n`, () => more(socket));
  return { socket, answer: done.promise };
}

describe("an upload", () => {
  test("is a file of its own until it is in a message", async () => {
    await using s = await start();
    let made: any;
    expect(await s.ada.hears(async () => { made = await upload(s.ada, "plan.pdf", "%PDF-1.7 …", { type: "text/plain" }); })).toEqual([]);
    expect(made).toEqual({ id: 1, user_id: s.ada.id, message_id: null, name: "plan.pdf", type: "application/pdf", size: 12, width: null, height: null, url: "/files/1/plan.pdf", created_at: NOW });
    expect(await s.ada.call("file.show", { file_id: 1 })).toEqual(made);
    const sent = await send(s.ada, "general", [1]);
    expect(sent.files).toEqual([{ ...made, message_id: sent.id }]);
    expect(await (await get(s.ben, made)).text()).toBe("%PDF-1.7 …");
    const where = s.server.app.files.pathOf(sha("%PDF-1.7 …"));
    expect(where.endsWith(path.join(sha("%PDF-1.7 …").slice(0, 2), sha("%PDF-1.7 …")))).toBe(true);
    expect([statSync(where).mode & 0o777, statSync(path.dirname(where)).mode & 0o777]).toEqual([0o600, 0o700]);
  });
  test("needs a name, something in it, and somebody who sends it from here", async () => {
    await using s = await start();
    const post = (who: Client, query: string, headers: Record<string, string> = {}, body: string | null = "x") => failed(who.fetch(`/api/v1/files${query}`, { method: "POST", body, headers }));
    expect(await post(s.ada, "")).toMatchObject({ status: 400, code: "invalid", field: "name" });
    expect(await post(s.ada, "?name=a.txt", {}, null)).toMatchObject({ status: 400, code: "invalid" });
    expect(await post(s.ada, "?name=a.txt", {}, "")).toMatchObject({ status: 400, code: "invalid" });
    expect(await post(s.server.nobody(), "?name=a.txt")).toMatchObject({ status: 401, code: "unauthorized" });
    expect(await post(s.ada, "?name=a.txt", { origin: "http://evil.example" })).toMatchObject({ status: 403, code: "forbidden" });
    expect((await s.server.bot("bot", s.ada).upload("a.txt", "x")).status).toBe(200); // a program needs no origin
    expect((await s.ada.fetch("/api/v1/files?name=a.txt")).status).toBe(404);
    expect(onDisk(s)).toEqual({ tmp: [], kept: [sha("x")] });
  });
  test("a picture says how large it is shown", async () => {
    await using s = await start();
    const size = async (query: string, body = bytes(PNG)) => { const { width, height } = await upload(s.ada, "a.png", body, { query }); return [width, height]; };
    expect(await size("&width=1600&height=1200")).toEqual([1600, 1200]);
    expect(await size("&width=1&height=65535")).toEqual([1, 65535]);
    for (const query of ["", "&width=1600", "&width=0&height=5", "&width=5&height=65536", "&width=1.5&height=5", "&width=-1&height=5", "&width=x&height=5"]) expect(await size(query)).toEqual([null, null]);
    expect(await size("&width=1600&height=1200", Buffer.from("no picture"))).toEqual([null, null]);
  });
  test("a name is only a name", async () => {
    await using s = await start();
    for (const [given, name] of [
      ["../../etc/passwd", "passwd"], ["C:\\Users\\ada\\plan.pdf", "plan.pdf"], ["a/b\\c.txt", "c.txt"], ["dir/", "file"], [".", "file"], ["x/..", "file"], ["\u202e\0", "file"], [" ", "file"], [".env", ".env"], ["...", "..."],
      ["  a \t\n b\x07\u202e.txt ", "a b.txt"], ["Zoë’s “plan” 🚲.pdf", "Zoë’s “plan” 🚲.pdf"], ["100% & more+.txt", "100% & more+.txt"], ["é".repeat(300) + ".tar.gz", "é".repeat(197) + ".gz"], ["🚲".repeat(200), "🚲".repeat(200)], ["🚲".repeat(201), "🚲".repeat(200)],
    ]) {
      const made = await upload(s.ada, given!, "x");
      expect([made.name, made.url]).toEqual([name!, `/files/${made.id}/${encodeURIComponent(name!)}`]);
      expect((await get(s.ada, made)).status).toBe(200);
    }
    expect(onDisk(s)).toEqual({ tmp: [], kept: [sha("x")] });
  });
  test("the same bytes twice are two files and one on disk", async () => {
    await using s = await start();
    const [one, two] = await Promise.all([upload(s.ada, "a.txt", "same"), upload(s.ben, "b.txt", "same")]);
    expect(one.id).not.toBe(two.id);
    expect(onDisk(s).kept).toEqual([sha("same")]);
    await s.ada.call("file.delete", { file_id: one.id });
    expect(await (await get(s.ben, two)).text()).toBe("same");
    await s.ben.call("file.delete", { file_id: two.id });
    expect(onDisk(s).kept).toEqual([]);
    const three = await upload(s.ada, "c.txt", "same");
    expect(three.id).toBeGreaterThan(two.id); // an old link leads to no new file
    expect(await (await get(s.ada, three)).text()).toBe("same");
  });
});

describe("the type", () => {
  const box = (brand: string) => Buffer.from(`\0\0\0\x18ftyp${brand}\0\0\0\0`, "latin1"), riff = (kind: string) => Buffer.from(`RIFF\x10\0\0\0${kind}fmt `, "latin1");
  const shown: [string, Buffer<ArrayBuffer>][] = [
    ["image/png", bytes(PNG)], ["image/jpeg", bytes("ffd8ffe0")], ["image/gif", Buffer.from("GIF87a.")], ["image/gif", Buffer.from("GIF89a")], ["image/webp", riff("WEBP")], ["image/avif", box("avif")], ["video/quicktime", box("qt  ")], ["audio/mp4", box("M4A ")],
    ...["isom", "iso2", "mp41", "mp42", "avc1", "M4V "].map((brand): [string, Buffer<ArrayBuffer>] => ["video/mp4", box(brand)]), ["video/webm", bytes("1a45dfa3")], ["audio/mpeg", Buffer.from("ID3\x04")],
    ...["fffb", "fff3", "fff2"].map((hex): [string, Buffer<ArrayBuffer>] => ["audio/mpeg", bytes(hex)]), ["audio/ogg", Buffer.from("OggS")], ["audio/wav", riff("WAVE")], ["application/pdf", Buffer.from("%PDF-")],
  ];
  test("the first bytes decide, and then it is shown in place", async () => {
    await using s = await start();
    for (const [type, body] of shown) {
      const made = await upload(s.ada, "a.html", body, { type: "text/html" }), answer = await get(s.ada, made);
      expect([made.type, answer.headers.get("content-type"), answer.headers.get("content-disposition")!.split(";")[0]]).toEqual([type, type, "inline"]);
      expect(Buffer.from(await answer.arrayBuffer())).toEqual(body);
    }
  });
  test("else what the client says, but for a type that is shown; and it is only downloaded", async () => {
    await using s = await start();
    const other = "application/octet-stream", svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>';
    for (const [said, type, body = "words"] of [
      ["text/plain", "text/plain"], ["Text/Plain; charset=utf-8", "text/plain"], ["image/svg+xml", "image/svg+xml", svg], ["application/xhtml+xml", "application/xhtml+xml"], ["application/vnd.ms-excel", "application/vnd.ms-excel"],
      ["text/html", other, "<script>alert(1)</script>"], ["TEXT/HTML; charset=utf-8", other], ["image/png", other], ["application/pdf", other], ["video/mp4", other], ["nonsense", other], ["a/b/c", other], ["/", other], ["a b/c", other],
      ["image/png", other, "\x89PN"], ["image/avif", other, "\0\0\0\x18ftypheic"], ["audio/wav", other, "RIFFxxxxAVI "], ["application/pdf", other, " %PDF-"],
    ]) {
      const made = await upload(s.ada, "a.png", body!, { type: said! }), { headers } = await get(s.ada, made);
      expect([said, made.type, headers.get("content-type"), headers.get("content-disposition")!.split(";")[0], headers.get("x-content-type-options")]).toEqual([said, type!, other, "attachment", "nosniff"]);
    }
    expect((await upload(s.ada, "a", new Uint8Array([1])) ).type).toBe(other); // nothing said
  });
});

describe("too big", () => {
  const LIMIT = 100_000, big = { status: 413, code: "too_large", message: "a.bin is too big. The limit is 0.1 MB." };
  test("at the limit, and one past it, said beforehand or counted", async () => {
    await using s = await start({ maxUpload: LIMIT });
    expect((await upload(s.ada, "a.bin", new Uint8Array(LIMIT))).size).toBe(LIMIT);
    expect(await failed(s.ada.upload("dir/a.bin", new Uint8Array(LIMIT + 1)))).toMatchObject(big);
    // Said, and nothing of it is waited for.
    const said = await raw(s, ["POST /api/v1/files?name=a.bin HTTP/1.1", `Content-Length: ${LIMIT + 1}`], () => {}).answer;
    expect(said).toStartWith("HTTP/1.1 413 ");
    expect(said).toContain(big.message);
    // Not said: it is counted.
    const chunk = `${(8192).toString(16)}\r\n${"x".repeat(8192)}\r\n`;
    const counted = await raw(s, ["POST /api/v1/files?name=a.bin HTTP/1.1", "Transfer-Encoding: chunked"], (socket) => { for (let i = 0; i < 14; i++) socket.write(chunk); }).answer;
    expect(counted).toStartWith("HTTP/1.1 413 ");
    expect(counted).toContain(big.message);
    await until(() => !onDisk(s).tmp.length);
    expect(onDisk(s).kept).toEqual([sha(new Uint8Array(LIMIT))]);
  });
  test("the limit is 50 MB, unless somebody says otherwise", async () => {
    await using s = await start();
    const { answer } = raw(s, ["POST /api/v1/files?name=plan.pdf HTTP/1.1", "Content-Length: 50000001"], () => {});
    expect(await answer).toContain("plan.pdf is too big. The limit is 50 MB.");
  });
});

test("a connection that breaks leaves nothing", async () => {
  await using s = await start();
  for (const head of ["Content-Length: 5000", "Transfer-Encoding: chunked"]) {
    const { socket, answer } = raw(s, ["POST /api/v1/files?name=a.bin HTTP/1.1", head], (socket) => socket.write(head.startsWith("T") ? "5\r\nhello\r\n" : "hello"));
    await until(() => onDisk(s).tmp.length === 1);
    socket.destroy();
    await answer;
    await until(() => onDisk(s).tmp.length === 0);
  }
  expect(onDisk(s).kept).toEqual([]);
  expect(s.server.app.store.read((tx) => tx.all("SELECT id FROM files"))).toEqual([]);
});

test("a full disk says so, and keeps nothing", async () => {
  await using s = await start();
  s.server.app.store.setMaxPages(1);
  let answer = await s.ada.upload("a.txt", "0");
  for (let i = 1; answer.status === 200 && i < 200; i++) answer = await s.ada.upload(`${"n".repeat(190)}${i}`, String(i)); // until the last page is full
  expect(await failed(answer)).toMatchObject({ status: 503, code: "unavailable", message: "The server’s disk is full. Ask the person who runs it to make room." });
  const rows = s.server.app.store.read((tx) => tx.all<{ sha256: string }>("SELECT sha256 FROM files ORDER BY sha256").map(({ sha256 }) => sha256));
  expect(onDisk(s)).toEqual({ tmp: [], kept: rows });
});

describe("a download", () => {
  test("has these headers, and errors as everywhere", async () => {
    await using s = await start();
    const made = await upload(s.ada, "Zoë “a” 'b' \"c\" (d)* 🚲;.png", bytes(PNG)), answer = await get(s.ada, made);
    const all = Object.fromEntries(answer.headers);
    expect(all).toMatchObject({
      "content-type": "image/png", "content-length": "8", "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "content-security-policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      "cross-origin-resource-policy": "same-origin", "cache-control": "private, no-cache", etag: `"${sha(bytes(PNG))}"`, "accept-ranges": "bytes",
      "content-disposition": "inline; filename=\"Zo_ _a_ 'b' _c_ (d)* _;.png\"; filename*=UTF-8''Zo%C3%AB%20%E2%80%9Ca%E2%80%9D%20%27b%27%20%22c%22%20%28d%29%2A%20%F0%9F%9A%B2%3B.png",
    });
    const head = await get(s.ada, made, {}, "HEAD");
    expect([head.status, await head.text(), head.headers.get("content-length"), head.headers.get("etag")]).toEqual([200, "", "8", all.etag!]);
    // The name in the address is for people: any one gives the file.
    for (const url of [`/files/${made.id}/other.html`, `/files/${made.id}/`, `/files/${made.id}/%2e%2e%2fx`]) expect((await s.ada.fetch(url)).headers.get("content-type")).toBe("image/png");
    for (const url of ["/files/999/a", "/files/0/a", "/files/x/a", "/files/1e0/a", "/files/-1/a", `/files/${"9".repeat(30)}/a`]) expect(await failed(s.ada.fetch(url))).toMatchObject({ status: 404, code: "not_found", message: "This file doesn’t exist." });
    for (const url of [`/files/${made.id}`, "/files/", `/files/${made.id}/a/b`]) expect(await failed(s.ada.fetch(url))).toMatchObject({ status: 404, code: "not_found" });
    for (const method of ["POST", "DELETE"]) expect((await get(s.ada, made, {}, method)).status).toBe(404);
  });
  test("a part of it, a part that is not there, and one that the browser has", async () => {
    await using s = await start();
    const made = await upload(s.ada, "a.txt", "0123456789"), tag = `"${sha("0123456789")}"`;
    for (const [range, part, from] of [["bytes=0-0", "0", "0-0"], ["bytes=2-4", "234", "2-4"], ["bytes=7-", "789", "7-9"], ["bytes=-3", "789", "7-9"], ["bytes=-50", "0123456789", "0-9"], ["bytes=5-500", "56789", "5-9"], ["bytes=0-", "0123456789", "0-9"], ["bytes=9-9", "9", "9-9"]]) {
      const answer = await get(s.ada, made, { range: range! });
      expect([range, answer.status, await answer.text(), answer.headers.get("content-range"), answer.headers.get("content-length"), answer.headers.get("etag")]).toEqual([range, 206, part!, `bytes ${from}/10`, String(part!.length), tag]);
    }
    for (const range of ["bytes=10-", "bytes=10-12", "bytes=5-2", "bytes=-0", "bytes=-", "bytes=a-b", "bytes", "lines=1-2", "bytes=99999999999999999999-"]) {
      const answer = await get(s.ada, made, { range });
      expect([range, answer.status, await answer.text(), answer.headers.get("content-range")]).toEqual([range, 416, "", "bytes */10"]);
    }
    const more = await get(s.ada, made, { range: "bytes=0-1,4-5" }); // several parts at once: all of it is an answer too
    expect([more.status, await more.text()]).toEqual([200, "0123456789"]);
    for (const known of [tag, `W/${tag}`, `"x", ${tag}`]) {
      const answer = await get(s.ada, made, { "if-none-match": known, range: "bytes=0-1" });
      expect([answer.status, await answer.text(), answer.headers.get("etag"), answer.headers.get("cache-control")]).toEqual([304, "", tag, "private, no-cache"]);
    }
    expect((await get(s.ada, made, { "if-none-match": '"x"' })).status).toBe(200);
  });
  test("a large one comes whole, and its end alone", async () => {
    await using s = await start();
    const body = new Uint8Array(3_000_000);
    for (let i = 0; i < body.length; i++) body[i] = i * 7919 >> 5;
    const made = await upload(s.ada, "a.bin", body), all = await get(s.ada, made), end = await get(s.ada, made, { range: "bytes=2900000-" });
    expect([sha(new Uint8Array(await all.arrayBuffer())), sha(new Uint8Array(await end.arrayBuffer()))]).toEqual([sha(body), sha(body.subarray(2_900_000))]);
  });
  test("for who can read the channel of its message, and not after they have left", async () => {
    await using s = await start();
    await s.ben.call("channel.create", { name: "secret", kind: "private" });
    await s.ben.call("channel.create", { name: "plans" });
    const loose = await upload(s.ben, "loose.txt", "loose"), open = await upload(s.ben, "open.txt", "open"), hidden = await upload(s.ben, "hidden.txt", "hidden");
    await send(s.ben, "plans", [open.id]);
    await send(s.ben, "secret", [hidden.id]);
    const none = { status: 404, code: "not_found", message: "This file doesn’t exist.", field: null };
    const bot = s.server.bot("bot", s.ada);
    for (const who of [s.ada, s.cara, bot]) {
      expect((await get(who, open)).status).toBe(200);
      expect((await who.call("file.show", { file_id: open.id })).name).toBe("open.txt");
      for (const { id, url } of [loose, hidden, { id: 999, url: "/files/999/x" }]) {
        expect(await failed(who.fetch(url))).toMatchObject(none);
        for (const op of ["file.show", "file.delete"] as const) expect(await who.fails(op, { file_id: id })).toMatchObject(none);
      }
    }
    expect([(await get(s.ben, loose)).status, (await get(s.ben, hidden)).status]).toEqual([200, 200]);
    expect(await failed(get(s.server.nobody(), open))).toMatchObject({ status: 401, code: "unauthorized", type: "application/json;charset=utf-8" });
    // Another site cannot look, but a browser says nothing of where a picture is asked from on plain HTTP.
    const { origin: _, ...plain } = s.ben.headers;
    expect((await fetch(s.server.url + open.url, { headers: plain })).status).toBe(200);

    await s.ben.call("channel.add_member", { channel: "secret", user: "cara" });
    const { headers } = await get(s.cara, hidden);
    await s.cara.call("channel.leave", { channel: "secret" });
    expect((await get(s.cara, hidden, { "if-none-match": headers.get("etag")! })).status).toBe(404);
    for (const input of [{}, { file_id: "1" }, { file_id: 1, name: "x" }]) expect((await s.ada.fails("file.show", input)).code).toBe("invalid");
  });
  test("somebody’s picture is for everyone who is signed in", async () => {
    await using s = await start();
    const picture = await upload(s.ben, "me.png", bytes(PNG)), next = await upload(s.ben, "me2.png", bytes(`${PNG}00`));
    const { user } = await s.ben.call("user.update", { avatar: picture.id });
    expect(user.avatar_url).toBe(picture.url);
    for (const who of [s.ada, s.cara]) expect([(await get(who, picture)).status, (await who.call("file.show", { file_id: picture.id })).message_id]).toEqual([200, null]);
    expect((await get(s.server.nobody(), picture)).status).toBe(401);
    expect(await s.cara.fails("file.delete", { file_id: picture.id })).toMatchObject({ status: 403 });
    for (const who of [s.ben, s.ada]) expect(await who.fails("file.delete", { file_id: picture.id })).toMatchObject({ status: 400, code: "invalid" });
    await s.ben.call("user.update", { avatar: next.id });
    expect((await get(s.ben, picture)).status).toBe(404);
    expect(onDisk(s).kept).toEqual([sha(bytes(`${PNG}00`))]);
  });
});

describe("file.delete", () => {
  test("its uploader or an admin, also in an archived channel", async () => {
    await using s = await start();
    const ids: number[] = [];
    for (const name of ["a", "b", "c"]) ids.push((await upload(s.ben, name, name)).id);
    await s.ben.call("channel.create", { name: "plans" });
    const sent = await send(s.ben, "plans", ids, "Look");
    await s.cara.call("channel.join", { channel: "plans" });
    expect(await s.cara.fails("file.delete", { file_id: ids[0] })).toMatchObject({ status: 403, code: "forbidden", message: "Only the person who uploaded it can delete a file, or an admin." });
    const [hers, other] = await heard(s.server, [s.cara, s.ada], async () => {
      expect(await s.ben.call("file.delete", { file_id: ids[0]! })).toEqual({});
      await s.ben.call("channel.archive", { channel: "plans" });
      await s.ada.call("file.delete", { file_id: ids[1]! });
      await s.ben.call("file.delete", { file_id: ids[2]! });
    });
    expect(types(hers!)).toEqual(["message.updated", "channel.archived", "message.updated", "message.updated"]);
    expect(types(other!)).toEqual(["channel.archived"]);
    expect(hers!.filter(({ type }) => type === "message.updated").map(({ data }) => data.message.files.length)).toEqual([0, 0, 0]); // an older event says what the message is now
    expect(await s.ben.call("message.show", { message_id: sent.id })).toEqual({ ...sent, files: [] }); // it has a text, so it stays
    expect((await s.ben.fails("file.delete", { file_id: ids[0] })).status).toBe(404);
    expect(onDisk(s).kept).toEqual([]);
  });
  test("a message with nothing left goes with its last file", async () => {
    await using s = await start();
    const root = await s.ada.call("message.send", { channel: 1, text: "Root" }), [a, b] = [await upload(s.ben, "a", "a"), await upload(s.ben, "b", "b")];
    const sent = await s.ben.call("message.send", { channel: 1, files: [a.id, b.id], thread: root.id });
    const [hers] = await heard(s.server, [s.cara], async () => { for (const { id } of [a, b]) await s.ben.call("file.delete", { file_id: id }); });
    expect(hers!.map(({ type, data }) => [type, data.message.deleted_at, data.thread.reply_count])).toEqual([["message.updated", NOW, 1], ["message.deleted", NOW, 0]]); // the older one is of a message that is gone since
    expect((await s.ben.fails("message.show", { message_id: sent.id })).code).toBe("not_found");
  });
  test("a message takes its files with it, but not bytes that another one has", async () => {
    await using s = await start();
    const [a, b, c] = [await upload(s.ben, "a", "same"), await upload(s.ben, "b", "own"), await upload(s.cara, "c", "same")];
    const sent = await send(s.ben, 1, [a.id, b.id], "Look");
    await send(s.cara, 1, [c.id]);
    await s.ben.call("message.delete", { message_id: sent.id });
    for (const file of [a, b]) expect((await get(s.ben, file)).status).toBe(404);
    expect([await (await get(s.ben, c)).text(), onDisk(s).kept]).toEqual(["same", [sha("same")]]);
  });
});

describe("the clean-up", () => {
  test("files that nobody sent go after a day, but no picture of a person", async () => {
    await using s = await start();
    const loose = await upload(s.ada, "loose", "loose"), sent = await upload(s.ada, "sent", "sent"), face = await upload(s.ada, "me.png", bytes(PNG));
    await send(s.ada, 1, [sent.id]);
    await s.ada.call("user.update", { avatar: face.id });
    s.server.clock.advance(86_400_000);
    const young = await upload(s.ada, "young", "young");
    s.server.app.cleanUp();
    expect((await get(s.ada, loose)).status).toBe(200); // a day, and not more
    s.server.clock.advance(1);
    s.server.app.cleanUp();
    expect(await Promise.all([loose, sent, face, young].map(async (file) => (await get(s.ada, file)).status))).toEqual([404, 200, 200, 200]);
    expect(onDisk(s).kept).toEqual([sha("sent"), sha(bytes(PNG)), sha("young")].sort());
  });
  test("what a crash left goes after an hour", async () => {
    await using s = await start();
    const { dir } = s.server.app.files, file = await upload(s.ada, "a", "a"), at = (hours: number) => new Date(Date.now() - hours * 3_600_000), lost = "ab".repeat(32), fresh = "cd".repeat(32);
    for (const [name, hours] of [[`ab/${lost}`, 1.1], [`cd/${fresh}`, 0.9], ["tmp/old", 1.1], ["tmp/new", 0.9]] as const) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), "x");
      utimesSync(path.join(dir, name), at(hours), at(hours));
    }
    utimesSync(s.server.app.files.pathOf(sha("a")), at(50), at(50)); // old, and a row names it
    writeFileSync(path.join(dir, ".DS_Store"), "x"); // not ours, and nothing stops at it
    s.server.app.cleanUp();
    expect(onDiskWithout(s, ".DS_Store")).toEqual({ tmp: ["new"], kept: [fresh, sha("a")].sort() });
    expect([(await get(s.ada, file)).status, s.server.logged]).toEqual([200, []]);
  });
});
function onDiskWithout({ server: { app: { files: { dir } } } }: Team, name: string) {
  expect(existsSync(path.join(dir, name))).toBe(true);
  const folders = readdirSync(dir).filter((folder) => folder !== name && folder !== "tmp");
  return { tmp: readdirSync(path.join(dir, "tmp")), kept: folders.flatMap((folder) => readdirSync(path.join(dir, folder))).sort() };
}
