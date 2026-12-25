/* What I have sent and the server has not taken yet (ui.md, section 6, "Sending"). It outlives the page. */
import { hashKey, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiError, call, type Schema } from "@/api/client";
import { addPending, dropPending, failPending, listKey, type Message, type Page, type Pending, putMessage, threadKey } from "@/api/messages";
import { keepMine, keptList } from "@/lib/drafts";

const PATIENCE = 15_000; // ms without an answer

/** One message on its way, as it is kept. */
type Unsent = { nonce: string; user: number; channel: number; thread: number | null; text: string; files: Schema<"File">[]; at: number };
/** `failed`: why it was not sent. While it is on its way there is nothing. */
type Letter = Unsent & { failed: string | null };

const NOT_SENT = "Not sent.";
const letters = new Map<string, Letter>();
let read = false;

const isUnsent = (one: unknown): one is Unsent => typeof one === "object" && one !== null && "nonce" in one && "user" in one && "channel" in one && "text" in one && "files" in one;

/** The ones here, and those of before the page was loaded: nobody is sending those any more. */
function all() {
  if (!read) for (const one of keptList("unsent").filter(isUnsent)) if (!letters.has(one.nonce)) letters.set(one.nonce, { ...one, failed: NOT_SENT });
  read = true;
  return letters;
}

/** Another tab has its own in there. */
function store(change: (kept: Unsent[]) => Unsent[]) {
  const next = change(keptList("unsent").filter(isUnsent));
  keepMine("unsent", next.length > 0 ? JSON.stringify(next) : "");
}

/** It has arrived, or nobody wants it any more. */
function done(nonce: string) {
  letters.delete(nonce);
  store((kept) => kept.filter((one) => one.nonce !== nonce));
}

const keyOf = ({ channel, thread }: Unsent) => (thread === null ? listKey(channel) : threadKey(thread));

let last = 0;
/** As the list shows it. Its id is below that of every message, and no other pending one has it. */
const pending = ({ failed, nonce, user, channel, thread, text, files, at }: Letter): Pending => ({
  failed,
  message: {
    id: --last, channel_id: channel, user_id: user, text, thread_id: thread, nonce, created_at: at, edited_at: null, deleted_at: null,
    reply_count: 0, last_reply_at: null, reply_user_ids: [], files, reactions: [], mentions: [], notifies: [],
  },
});

const newNonce = () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join(""); // randomUUID is not there on plain HTTP

const queues = new Map<number, Promise<void>>();

/** One after the other in a channel, so that they arrive in the order in which they were written. */
function deliver(qc: QueryClient, letter: Letter) {
  const { nonce, channel, thread, text, files } = letter, over = AbortSignal.timeout(PATIENCE);
  const go = async () => {
    if (letters.get(nonce) !== letter) return; // taken back while it waited
    try {
      over.throwIfAborted();
      const answer = await call("message.send", { channel, thread: thread ?? undefined, text, files: files.map(({ id }) => id), nonce }, over);
      done(nonce);
      putMessage(qc, answer);
    } catch (error) {
      if (letters.get(nonce) !== letter) return; // its event has come
      const why = error instanceof ApiError && error.status >= 400 && error.status < 500 ? error.message : NOT_SENT; // a refusal says why
      letters.set(nonce, { ...letter, failed: why });
      failPending(qc, keyOf(letter), nonce, why);
    }
  };
  queues.set(channel, (queues.get(channel) ?? Promise.resolve()).then(go));
}

function post(qc: QueryClient, letter: Letter) {
  letters.set(letter.nonce, letter);
  addPending(qc, keyOf(letter), pending(letter));
  deliver(qc, letter);
}

/** Puts a message in the list and on its way. */
export function send(qc: QueryClient, what: Pick<Unsent, "user" | "channel" | "thread" | "text" | "files">) {
  const letter = { ...what, nonce: newNonce(), at: Date.now() };
  store((kept) => [...kept, letter]);
  post(qc, { ...letter, failed: null });
}

/** "Try again". The nonce stays, so it cannot arrive twice. */
export function sendAgain(qc: QueryClient, { nonce }: Message) {
  const letter = nonce === null ? undefined : all().get(nonce);
  if (letter?.failed != null) post(qc, { ...letter, failed: null });
}

/** "Delete", on a message that was not sent. */
export function discard(qc: QueryClient, { nonce }: Message) {
  const letter = nonce === null ? undefined : all().get(nonce);
  if (!letter) return;
  done(letter.nonce);
  dropPending(qc, keyOf(letter), letter.nonce);
}

/** Lays what is unsent on a list that was read, and forgets what the list has already. */
export function settle(qc: QueryClient, user: number, channel: number, thread: number | null) {
  for (const letter of all().values()) {
    if (letter.user !== user || letter.channel !== channel || letter.thread !== thread) continue;
    const page = qc.getQueryData<Page>(keyOf(letter)), is = (m: Message) => m.nonce === letter.nonce && m.user_id === user;
    if (!page) return;
    if (page.items.some(is) || page.beyond?.some(is)) done(letter.nonce);
    else if (!page.pending?.some(({ message }) => is(message))) addPending(qc, keyOf(letter), pending(letter));
  }
}

/** Keeps what is unsent in the list of a conversation, also when that is read again. */
export function useUnsent(qc: QueryClient, user: number, channel: number, thread: number | null) {
  useEffect(() => {
    const list = hashKey(thread === null ? listKey(channel) : threadKey(thread));
    const look = () => settle(qc, user, channel, thread);
    look();
    return qc.getQueryCache().subscribe(({ type, query }) => { if (type === "updated" && query.queryHash === list) look(); });
  }, [qc, user, channel, thread]);
}
