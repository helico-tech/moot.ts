import type { Of } from "./index";
import type { Message } from "../../api/types";
import type { App } from "../app";
import { callerOf, isAdmin } from "../auth";
import { conflict, forbidden, invalid, notFound } from "../fail";
import type { Tx } from "../store";
import { type Door, door, members, readable } from "../store/channels";
import { attach, looseFile, removeFilesOf } from "../store/files";
import { addMessage, address, countReplies, emojiOn, erase, message as messageIn, messages, messageWithNonce, react, rewriteEvents, search as find, setText, shownMessage, thread as threadOf, unreact } from "../store/messages";
import { user as userIn } from "../store/people";
import * as text from "../text";
import { mustBeIn, mustBeOpen, seen } from "./channel";
import { cursorOf, limitOf, page } from "./page";

const gone = () => notFound("That message is gone.");
/** The root of the thread that a message is in, when it still shows. A reply leads to its root. */
function rootOf(tx: Tx, id: number, channel: number) {
  const found = messageIn(tx, id), root = found && (found.thread_id ?? found.id);
  if (!found || found.channel_id !== channel || !shownMessage(tx, root!)) throw gone();
  return root!;
}
/** A message that still shows, in a channel that they can read. The same words for one that is somewhere else: nobody learns that there is one. */
function shown(tx: Tx, id: number, me: number): { message: Message; at: Door & { id: number } } {
  const message = shownMessage(tx, id);
  if (!message) throw gone();
  try { return { message, at: seen(tx, message.channel_id, me) }; } catch { throw gone(); }
}
/** One that is there: not only what is left of it. */
function whole(tx: Tx, id: number, me: number) {
  const found = shown(tx, id, me);
  if (found.message.deleted_at !== null) throw gone();
  return found;
}
/** Says what a message is now, and lets no older text linger. */
export function changed(tx: Tx, type: "message.updated" | "message.deleted", id: number) {
  const message = messageIn(tx, id);
  rewriteEvents(tx, message);
  tx.emit(type, { message, thread: message.thread_id === null ? null : threadOf(tx, message.thread_id) }, { channel: message.channel_id }, id);
  return message;
}
/** What goes with a message. The names of its bytes, which go after the commit. */
export function remove(tx: Tx, message: Message) {
  const bytes = removeFilesOf(tx, message.id);
  erase(tx, message.id);
  if (message.thread_id !== null) countReplies(tx, message.thread_id);
  changed(tx, "message.deleted", message.id);
  return bytes;
}

type New = { channel: number | string; user: number; text: string; thread?: number | undefined; files?: number[]; nonce?: string | undefined };
/** Writes a message, for a person, a bot or a webhook. */
export function post(app: App, { channel, user, text: typed, thread, files = [], nonce }: New): Message {
  const ids = [...new Set(files)];
  if (ids.length > 10) throw invalid("You can add 10 files at a time.").at("files");
  const words = text.message(typed, ids.length > 0);
  if (nonce !== undefined) text.nonce(nonce);
  const { message, at, notified } = app.store.write((tx) => {
    const at = seen(tx, channel, user);
    // Before the rest: whoever tries again gets the answer that was lost, also when the channel has been archived since.
    const first = nonce === undefined ? undefined : messageWithNonce(tx, user, nonce);
    if (first) return { message: first, at, notified: [] };
    mustBeIn(at);
    mustBeOpen(at);
    const root = thread === undefined ? null : rootOf(tx, thread, at.id);
    for (const file of ids) if (!looseFile(tx, file, user)) throw notFound("This file doesn’t exist.").at("files");
    const id = addMessage(tx, at.id, user, words, root, nonce ?? null);
    for (const file of ids) attach(tx, file, id);
    if (root !== null) countReplies(tx, root);
    const notified = address(tx, { id, channel_id: at.id, user_id: user, text: words, thread_id: root }, at.kind === "dm"), message = messageIn(tx, id);
    tx.emit("message.created", { message, thread: root === null ? null : threadOf(tx, root) }, { channel: at.id }, id);
    return { message, at, notified };
  });
  app.push.notify(message, at, notified);
  return message;
}

export const message: Of<"message"> = {
  send: (app, cx, input) => post(app, { ...input, user: callerOf(cx).id }),
  list(app, cx, { channel, thread, before, after, around, limit }) {
    const { id: me } = callerOf(cx), parts = [before, after, around].filter((id) => id !== undefined);
    if (parts.length > 1) throw invalid("Use one of before, after and around.");
    const part = before !== undefined ? { before } : after !== undefined ? { after } : around !== undefined ? { around } : undefined, most = limitOf(limit, 200);
    return app.store.read((tx) => {
      const id = readable(tx, channel, me);
      return messages(tx, id, thread === undefined ? undefined : rootOf(tx, thread, id), part, most);
    });
  },
  show(app, cx, { message_id }) {
    const { id: me } = callerOf(cx);
    return app.store.read((tx) => shown(tx, message_id, me).message);
  },
  edit(app, cx, input) {
    const { id: me } = callerOf(cx), words = text.message(input.text, true);
    return app.store.write((tx) => {
      const { message, at } = whole(tx, input.message_id, me);
      mustBeIn(at);
      if (message.user_id !== me) throw forbidden("Only its author can edit a message.");
      mustBeOpen(at);
      if (!words && !message.files.length) throw invalid("Delete the message instead.").at("text");
      if (words === message.text) return message;
      setText(tx, message.id, words);
      address(tx, { ...message, text: words }, at.kind === "dm");
      return changed(tx, "message.updated", message.id);
    });
  },
  delete(app, cx, { message_id }) {
    const caller = callerOf(cx);
    app.files.drop(app.store.write((tx) => {
      const { message } = whole(tx, message_id, caller.id);
      if (message.user_id !== caller.id && !isAdmin(caller)) throw forbidden("Only its author or an admin can delete a message.");
      return remove(tx, message);
    }));
    return {};
  },
  react(app, cx, input) {
    const { id: me } = callerOf(cx), emoji = text.emoji(input.emoji);
    return app.store.write((tx) => {
      const { message, at } = whole(tx, input.message_id, me), all = emojiOn(tx, message.id);
      mustBeIn(at);
      mustBeOpen(at);
      if (!all.includes(emoji) && all.length >= 20) throw conflict("A message can have 20 different emoji.").at("emoji");
      if (!react(tx, message.id, me, emoji)) return message;
      return reacted(tx, "reaction.added", message, emoji, me);
    });
  },
  unreact(app, cx, input) {
    const { id: me } = callerOf(cx), emoji = text.emoji(input.emoji);
    return app.store.write((tx) => {
      const { message, at } = whole(tx, input.message_id, me);
      mustBeIn(at);
      mustBeOpen(at);
      if (!unreact(tx, message.id, me, emoji)) return message;
      return reacted(tx, "reaction.removed", message, emoji, me);
    });
  },
};
function reacted(tx: Tx, type: "reaction.added" | "reaction.removed", { id, channel_id }: Message, emoji: string, me: number) {
  const now = messageIn(tx, id);
  rewriteEvents(tx, now); // whoever reads an old event sees the message as it is
  tx.emit(type, { channel_id, message_id: id, emoji, user_id: me }, { channel: channel_id });
  return now;
}

export const search: Of<"search"> = {
  messages(app, cx, input) {
    const { id: user } = callerOf(cx), query = text.search(input.query), before = cursorOf(input.cursor, Number.MAX_SAFE_INTEGER);
    return page(limitOf(input.limit, 100), ({ id }) => id, (most) => app.store.read((tx) => find(tx, {
      query, user, before, most, from: input.from, to: input.to,
      channel: input.channel === undefined ? undefined : readable(tx, input.channel, user),
      author: input.author === undefined ? undefined : userIn(tx, input.author).id,
    })));
  },
};

export const typing: Of<"typing"> = {
  start(app, cx, { channel }) {
    const { id: me } = callerOf(cx);
    const { id, others } = app.store.read((tx) => {
      const id = readable(tx, channel, me), at = door(tx, id, me);
      mustBeIn(at);
      mustBeOpen(at);
      return { id, others: members(tx, id, 0, -1).map(({ user_id }) => user_id).filter((user) => user !== me) };
    });
    app.hub.tell("typing", { channel_id: id, user_id: me }, new Set(others));
    return {};
  },
};
