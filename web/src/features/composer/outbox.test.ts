import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { applyEvent } from "@/api/events";
import { listKey, type Message, type Page } from "@/api/messages";
import { claim, keptList } from "@/lib/drafts";
import { discard, send, sendAgain, settle } from "./outbox";

const empty = { items: [], count: 0, limit: 50, truncated: false, has_older: false, has_newer: false, root: null } satisfies Page;
type Sent = { text: string; nonce: string };
let asked: Sent[], held: ((answer: Response | Error) => void)[], next = 0;

const message = ({ text, nonce }: Sent): Message => ({
  id: ++next, channel_id: 1, user_id: 2, text, thread_id: null, nonce, created_at: 1, edited_at: null, deleted_at: null, reply_count: 0, last_reply_at: null,
  reply_user_ids: [], files: [], reactions: [], mentions: [], notifies: [],
});
const list = () => { const qc = new QueryClient(); qc.setQueryData<Page>(listKey(1), empty); return qc; };
const shown = (qc: QueryClient) => { const page = qc.getQueryData<Page>(listKey(1))!; return { items: page.items.map(({ text }) => text), pending: (page.pending ?? []).map(({ message, failed }) => [message.text, failed]) }; };
const say = (qc: QueryClient, text: string) => send(qc, { user: 2, channel: 1, thread: null, text, files: [] });
const answered = (n: number) => vi.waitFor(() => { expect(held.length).toBe(n); });
const quiet = () => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  asked = [];
  held = [];
  const all = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => all.set(key, value), removeItem: (key: string) => all.delete(key) });
  vi.stubGlobal("fetch", async (_: string, { body }: { body: string }) => {
    asked.push(JSON.parse(body) as Sent);
    const answer = await new Promise<Response | Error>((go) => held.push(go));
    if (answer instanceof Error) throw answer;
    return answer;
  });
  claim(2);
});
afterEach(() => vi.unstubAllGlobals());

test("it is there at once, and they go one after the other", async () => {
  const qc = list();
  say(qc, "one");
  say(qc, "two");
  expect(shown(qc)).toEqual({ items: [], pending: [["one", null], ["two", null]] });
  await answered(1);
  await quiet();
  expect(asked.map(({ text }) => text)).toEqual(["one"]);
  held[0]!(Response.json(message(asked[0]!)));
  await answered(2);
  expect(shown(qc)).toEqual({ items: ["one"], pending: [["two", null]] });
  held[1]!(Response.json(message(asked[1]!)));
  await vi.waitFor(() => { expect(shown(qc)).toEqual({ items: ["one", "two"], pending: [] }); });
  expect(keptList("unsent")).toEqual([]);
});

test("one that fails stays, and goes again with the same nonce", async () => {
  const qc = list();
  say(qc, "wait for me");
  await answered(1);
  held[0]!(new TypeError("Failed to fetch"));
  await vi.waitFor(() => { expect(shown(qc).pending[0]![1]).not.toBeNull(); });
  expect(keptList("unsent")).toHaveLength(1);
  sendAgain(qc, qc.getQueryData<Page>(listKey(1))!.pending![0]!.message);
  expect(shown(qc).pending).toEqual([["wait for me", null]]);
  await answered(2);
  expect(asked[1]!.nonce).toBe(asked[0]!.nonce);
  held[1]!(Response.json(message(asked[1]!)));
  await vi.waitFor(() => { expect(shown(qc)).toEqual({ items: ["wait for me"], pending: [] }); });
});

test("one that nobody wants any more is gone, here and in what is kept", async () => {
  const qc = list();
  say(qc, "never mind");
  await answered(1);
  held[0]!(Response.json({ error: { code: "forbidden", message: "Join #plans first.", field: null, retry_after: null } }, { status: 403 }));
  await vi.waitFor(() => { expect(shown(qc).pending).toEqual([["never mind", "Join #plans first."]]); });
  discard(qc, qc.getQueryData<Page>(listKey(1))!.pending![0]!.message);
  expect(shown(qc).pending).toEqual([]);
  expect(keptList("unsent")).toEqual([]);
});

test("a list that is read again gets back what is on its way, and not what has arrived by its event", async () => {
  const qc = list();
  say(qc, "still going");
  await answered(1);
  qc.setQueryData<Page>(listKey(1), empty);
  settle(qc, 2, 1, null);
  expect(shown(qc).pending).toEqual([["still going", null]]);
  const arrived = message(asked[0]!);
  applyEvent(qc, { seq: 1, at: 1, type: "message.created", data: { message: arrived, thread: null } });
  settle(qc, 2, 1, null);
  expect(shown(qc)).toEqual({ items: ["still going"], pending: [] });
  expect(keptList("unsent")).toEqual([]);
  held[0]!(new TypeError("Failed to fetch")); // the answer is lost, the message is not
  await quiet();
  expect(shown(qc)).toEqual({ items: ["still going"], pending: [] });
});
