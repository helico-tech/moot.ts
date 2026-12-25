import type { Of } from "./index";
import { callerOf, hash, secret } from "../auth";
import { conflict, invalid, notFound } from "../fail";
import type { Tx } from "../store";
import { channelIdsOf } from "../store/channels";
import { addIncoming, addOutgoing, removeWebhook, webhook as webhookIn, webhooks } from "../store/events";
import { isTaken } from "../store/people";
import * as text from "../text";
import { enter, exit, mustBeIn, mustBeOpen, seen } from "./channel";
import { short } from "./page";
import { addBot, deactivate } from "./user";

const MOST = 50;
/** A handle made from a name, and one that nobody has. */
function freeHandle(tx: Tx, name: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9._-]/g, "-").replace(/^[^a-z]+/, "").slice(0, 32).replace(/[^a-z0-9]+$/, "") || "hook";
  for (let n = 1; ; n++) {
    const end = n === 1 ? "" : `-${n}`, handle = `${base.slice(0, 32 - end.length).replace(/[^a-z0-9]+$/, "")}${end}`;
    if (text.handleOrNone(handle) && !isTaken(tx, handle)) return handle;
  }
}
function addressOf(typed: string) {
  let url: URL | undefined;
  try { url = new URL(typed.trim()); } catch { /* below */ }
  if (!url || !["http:", "https:"].includes(url.protocol) || typed.length > 2000) throw invalid("Use an address that starts with https:// or http://.").at("url");
  if (url.username || url.password) throw invalid("Use an address without a name and password in it.").at("url");
  return url;
}

export const webhook: Of<"webhook"> = {
  create(app, cx, input) {
    const { id: me } = callerOf(cx), mustFit = (tx: Tx) => { if (webhooks(tx).length >= MOST) throw conflict(`There are already ${MOST} webhooks. Delete one first.`); };
    if (input.kind === "incoming") {
      if (input.url !== undefined) throw invalid("An incoming webhook has no address of its own.").at("url");
      const name = text.name(input.name ?? ""), { address } = cx.browser, token = secret();
      if (input.channel === undefined) throw invalid("Pick a channel.").at("channel");
      const made = app.store.write((tx) => {
        const at = seen(tx, input.channel!, me);
        if (at.kind === "dm") throw invalid("This is a direct message.").at("channel");
        mustBeIn(at);
        mustBeOpen(at);
        mustFit(tx);
        const bot = addBot(tx, freeHandle(tx, name), name);
        enter(tx, at.id, bot.id, me);
        return addIncoming(tx, name, at.id, bot.id, hash(token), me);
      });
      return { webhook: made, url: `${address ?? ""}/hooks/${token}`, secret: null };
    }
    if (input.channel !== undefined) throw invalid("An outgoing webhook gets the events of every public channel.").at("channel");
    const url = addressOf(input.url ?? ""), name = text.name(input.name ?? url.host.slice(0, 80)), key = secret();
    const made = app.store.write((tx) => { mustFit(tx); return addOutgoing(tx, name, url.href, key, me); });
    app.webhooks.add(made.id);
    return { webhook: made, url: null, secret: key };
  },
  list: (app) => short(app.store.read(webhooks), MOST),
  delete(app, cx, { webhook_id }) {
    const { id: me } = callerOf(cx);
    app.store.write((tx) => {
      const found = webhookIn(tx, webhook_id);
      if (!found) throw notFound("That webhook doesn’t exist.");
      removeWebhook(tx, found.id);
      if (found.user_id === null) return;
      for (const channel of channelIdsOf(tx, found.user_id)) exit(tx, channel, found.user_id, me);
      deactivate(tx, found.user_id);
    });
    app.webhooks.wake();
    return {};
  },
};
