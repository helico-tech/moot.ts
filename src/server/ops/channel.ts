import type { Of } from "./index";
import type { EventType } from "../../api/types";
import { callerOf, isAdmin } from "../auth";
import { conflict, forbidden, invalid } from "../fail";
import type { Tx } from "../store";
import { addChannel, addDm, addMember, channel as channelIn, channelFor, channels, dm as dmWith, type Door, door, isChannel, markRead, member, members, membership, readable, removeMember, setArchived, setChannel, setNotify } from "../store/channels";
import { channelOfMessage, newestIn } from "../store/messages";
import { generalId, me as meOf, user as userIn } from "../store/people";
import * as text from "../text";
import { cursorOf, limitOf, page } from "./page";

type Ref = number | string;
/** Puts somebody in a channel. The past is not unread for them. */
export function enter(tx: Tx, channel: number, user: number, by: number) {
  addMember(tx, channel, user);
  tx.emit("member.joined", { channel: channelIn(tx, channel), user_id: user, by_id: by }, { channel, user });
  tx.emit("read.updated", { membership: membership(tx, channel, user) }, { user });
}
export function exit(tx: Tx, channel: number, user: number, by: number) {
  removeMember(tx, channel, user);
  tx.emit("member.left", { channel: channelIn(tx, channel), user_id: user, by_id: by }, { channel, user });
}
/** Tells everyone who can read a channel what it is now. */
function tell(tx: Tx, type: Extract<EventType, `channel.${string}`>, id: number) {
  const channel = channelIn(tx, id);
  tx.emit(type, { channel }, { channel: channel.kind === "public" ? null : id });
}
/** The channel that somebody means, when they can read it, and whether they can write there. */
export function seen(tx: Tx, channel: Ref, me: number): Door & { id: number } {
  const id = readable(tx, channel, me);
  return { id, ...door(tx, id, me) };
}
/** The same, for what cannot be done to a direct message. */
function named(tx: Tx, channel: Ref, me: number) {
  const found = seen(tx, channel, me);
  if (found.kind === "dm") throw invalid("This is a direct message.");
  return found;
}
/** Nobody can look at a direct message that they are not in. */
export function mustBeIn({ in: isIn, name }: Door) { if (!isIn) throw forbidden(`Join #${name} first.`); }
export function mustBeOpen({ archived, name }: Door) { if (archived) throw conflict(`#${name} is archived.`); }
/** Fails when a channel has this name, whether the caller may know of it or not. */
function mustBeFree(tx: Tx, name: string) { if (isChannel(tx, name)) throw conflict(`There is already a channel called #${name}.`).at("name"); }

export const channel: Of<"channel"> = {
  create(app, cx, input) {
    const { id: me } = callerOf(cx), name = text.channelName(input.name), topic = text.topic(input.topic);
    return app.store.write((tx) => {
      mustBeFree(tx, name);
      const id = addChannel(tx, input.kind, name, topic, me);
      tell(tx, "channel.created", id);
      enter(tx, id, me, me);
      return channelFor(tx, id, me);
    });
  },
  list(app, cx, { archived, cursor, limit }) {
    const { id: me } = callerOf(cx), after = cursorOf(cursor, 0);
    return page(limitOf(limit, 1000), ({ id }) => id, (most) => app.store.read((tx) => channels(tx, me, archived, after, most)));
  },
  show(app, cx, { channel }) {
    const { id: me } = callerOf(cx);
    return app.store.read((tx) => channelFor(tx, readable(tx, channel, me), me));
  },
  update(app, cx, input) {
    const { id: me } = callerOf(cx), newName = input.name === undefined ? undefined : text.channelName(input.name), newTopic = input.topic === undefined ? undefined : text.topic(input.topic);
    return app.store.write((tx) => {
      const found = named(tx, input.channel, me);
      mustBeIn(found);
      mustBeOpen(found);
      const before = channelFor(tx, found.id, me), name = newName ?? before.name!, topic = newTopic ?? before.topic;
      if (name === before.name && topic === before.topic) return before;
      if (name !== before.name) mustBeFree(tx, name);
      setChannel(tx, found.id, name, topic);
      tell(tx, "channel.updated", found.id);
      return channelFor(tx, found.id, me);
    });
  },
  archive(app, cx, input) {
    const caller = callerOf(cx);
    return app.store.write((tx) => {
      const { id, name, created_by, archived } = named(tx, input.channel, caller.id);
      if (!isAdmin(caller) && created_by !== caller.id) throw forbidden(`Only an admin can do this, or the person who made #${name}.`);
      if (id === generalId(tx)) throw conflict(`Everyone starts in #${name}. It stays open.`);
      if (!archived) { setArchived(tx, id, tx.now); tell(tx, "channel.archived", id); }
      return channelFor(tx, id, caller.id);
    });
  },
  unarchive(app, cx, input) {
    const { id: me } = callerOf(cx);
    return app.store.write((tx) => {
      const { id, archived } = seen(tx, input.channel, me);
      if (archived) { setArchived(tx, id, null); tell(tx, "channel.unarchived", id); }
      return channelFor(tx, id, me);
    });
  },
  join(app, cx, input) {
    const { id: me } = callerOf(cx);
    return app.store.write((tx) => {
      const found = seen(tx, input.channel, me);
      mustBeOpen(found);
      if (!found.in) enter(tx, found.id, me, me);
      return channelFor(tx, found.id, me);
    });
  },
  leave(app, cx, input) {
    const { id: me } = callerOf(cx);
    app.store.write((tx) => leave(tx, named(tx, input.channel, me), me, me));
    return {};
  },
  members(app, cx, { channel, cursor, limit }) {
    const { id: me } = callerOf(cx), after = cursorOf(cursor, 0);
    return page(limitOf(limit, 1000), ({ user_id }) => user_id, (most) => app.store.read((tx) => members(tx, readable(tx, channel, me), after, most)));
  },
  add_member(app, cx, input) {
    const { id: me } = callerOf(cx);
    return app.store.write((tx) => {
      const found = named(tx, input.channel, me), who = userIn(tx, input.user);
      mustBeIn(found);
      mustBeOpen(found);
      if (who.deactivated_at !== null) throw conflict(`${who.name} is deactivated.`).at("user");
      if (!member(tx, found.id, who.id)) enter(tx, found.id, who.id, me);
      return member(tx, found.id, who.id)!;
    });
  },
  remove_member(app, cx, input) {
    const caller = callerOf(cx);
    app.store.write((tx) => {
      const found = named(tx, input.channel, caller.id), { id } = userIn(tx, input.user);
      if (!isAdmin(caller) && found.created_by !== caller.id && id !== caller.id) throw forbidden(`Only an admin can do this, or the person who made #${found.name}.`);
      leave(tx, found, id, caller.id);
    });
    return {};
  },
  mark_read(app, cx, { channel, message_id }) {
    const { id: me } = callerOf(cx);
    return app.store.write((tx) => {
      const found = seen(tx, channel, me);
      mustBeIn(found);
      if (message_id !== undefined && channelOfMessage(tx, message_id) !== found.id) throw invalid("That message is not in this conversation.").at("message_id");
      const moved = markRead(tx, found.id, me, message_id ?? newestIn(tx, found.id)), mine = membership(tx, found.id, me);
      if (moved) tx.emit("read.updated", { membership: mine }, { user: me });
      return mine;
    });
  },
  set_notify(app, cx, { channel, notify }) {
    const { id: me } = callerOf(cx);
    return app.store.write((tx) => {
      const found = seen(tx, channel, me);
      mustBeIn(found);
      const changed = setNotify(tx, found.id, me, notify ?? null), mine = membership(tx, found.id, me);
      if (changed) tx.emit("notify.updated", { notify: meOf(tx, me).notify, membership: mine }, { user: me });
      return mine;
    });
  },
};
function leave(tx: Tx, { id, name }: Door & { id: number }, user: number, by: number) {
  if (id === generalId(tx)) throw conflict(`Everyone starts in #${name}. Nobody can leave it.`);
  if (member(tx, id, user)) exit(tx, id, user, by);
}

export const dm: Of<"dm"> = {
  open(app, cx, { users }) {
    const { id: me } = callerOf(cx);
    if (!users.length) throw invalid("Pick at least one person.").at("users");
    if (users.length > 8) throw invalid("At most 8 people, you included.").at("users");
    return app.store.write((tx) => {
      const people = users.map((who) => userIn(tx, who)), ids = [...new Set([me, ...people.map(({ id }) => id)])].sort((a, b) => a - b);
      if (ids.length > 8) throw invalid("At most 8 people, you included.").at("users");
      const key = ids.join("-"), known = dmWith(tx, key);
      if (known !== undefined) return channelFor(tx, known, me);
      const gone = people.find(({ deactivated_at }) => deactivated_at !== null);
      if (gone) throw conflict(`${gone.name} is deactivated.`).at("users");
      const id = addDm(tx, key, me);
      for (const user of ids) addMember(tx, id, user);
      tell(tx, "channel.created", id);
      for (const user of ids) tx.emit("read.updated", { membership: membership(tx, id, user) }, { user });
      return channelFor(tx, id, me);
    });
  },
};
