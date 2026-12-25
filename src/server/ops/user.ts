import type { Of } from "./index";
import type { User } from "../../api/types";
import type { App } from "../app";
import type { Cx } from "../auth";
import { callerOf, hash, isAdmin, personOf, secret } from "../auth";
import { conflict, forbidden, invalid, notFound } from "../fail";
import type { Tx } from "../store";
import { isHookBot } from "../store/events";
import { file, looseFile, removeFile } from "../store/files";
import { activeOwners, addReset, addToken, addUser, avatarOf, endPowers, endSessions, endToken, endTokensOf, isTaken, me as meOf, removeSubscriptionsOf, revokeInvitesBy, revokeResetsFor, setDeactivated, setProfile, setRole, token as tokenIn, tokens, user as userIn, users } from "../store/people";
import type { Caller } from "../store/people";
import * as text from "../text";
import { cursorOf, limitOf, page, short } from "./page";

const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp"], PICTURE = 2_000_000;
/** An admin cannot act on an owner. */
function mustBeAbove(caller: Caller, { role }: User) { if (caller.role !== "owner" && role === "owner") throw forbidden("Only an owner can do this."); }
function mustNotBeLast(tx: Tx, { role, deactivated_at }: User) {
  if (role === "owner" && deactivated_at === null && activeOwners(tx) < 2) throw conflict("Make someone else an owner first.");
}
/** A bot that an admin may act for, or whoever asks. */
function mine(tx: Tx, cx: Cx, who: number | string | undefined): User {
  const caller = callerOf(cx), found = userIn(tx, who ?? caller.id);
  if (found.id !== caller.id && !(found.kind === "bot" && isAdmin(caller))) throw forbidden(found.kind === "bot" ? "Only an admin can do this." : "Only they can do this.");
  return found;
}

export const user: Of<"user"> = {
  list(app, _, { cursor, limit }) {
    const after = cursorOf(cursor, 0);
    return page(limitOf(limit, 1000), ({ id }) => id, (most) => app.store.read((tx) => users(tx, after, most)));
  },
  show: (app, _, input) => app.store.read((tx) => userIn(tx, input.user)),
  update(app, cx, input) {
    const name = input.name === undefined ? undefined : text.name(input.name), handle = input.handle === undefined ? undefined : text.handle(input.handle);
    const status = input.status === undefined ? undefined : text.status(input.status), caller = callerOf(cx);
    if (input.avatar !== undefined && input.remove_avatar) throw invalid("Give a picture or remove it, not both.").at("avatar");
    const { out, bytes } = app.store.write((tx) => {
      const { id } = mine(tx, cx, input.user), before = meOf(tx, id), old = avatarOf(tx, id);
      if (handle !== undefined && handle !== before.user.handle && isTaken(tx, handle)) throw conflict("That handle is taken.").at("handle");
      let avatar = input.remove_avatar ? null : old;
      if (input.avatar !== undefined && input.avatar !== old) {
        const picture = looseFile(tx, input.avatar, caller.id);
        if (!picture) throw notFound("This file doesn’t exist.").at("avatar");
        if (!PICTURES.includes(picture.type)) throw invalid("Use a PNG, JPEG, GIF or WebP picture.").at("avatar");
        if (picture.size > PICTURE) throw invalid("Use a picture of at most 2 MB.").at("avatar");
        avatar = picture.id;
      }
      setProfile(tx, id, { name: name ?? before.user.name, handle: handle ?? before.user.handle, status: status ?? before.user.status, avatar, notify: input.notify ?? before.notify });
      const bytes = old !== null && old !== avatar ? [file(tx, old)!.sha256] : [];
      if (bytes.length) removeFile(tx, old!);
      const out = meOf(tx, id);
      if (JSON.stringify(out.user) !== JSON.stringify(before.user)) tx.emit("user.updated", { user: out.user });
      if (out.notify !== before.notify) tx.emit("notify.updated", { notify: out.notify, membership: null }, { user: id });
      return { out, bytes };
    });
    app.files.drop(bytes);
    return out;
  },
  set_role(app, cx, input) {
    const caller = callerOf(cx);
    return app.store.write((tx) => {
      const who = userIn(tx, input.user);
      mustBeAbove(caller, who);
      if (input.role === "owner" && caller.role !== "owner") throw forbidden("Only an owner can do this.");
      if (who.kind === "bot") throw invalid("A bot has no role.").at("user");
      if (who.deactivated_at !== null) throw conflict(`${who.name} is deactivated.`).at("user");
      if (who.role === input.role) return who;
      if (input.role !== "owner") mustNotBeLast(tx, who);
      setRole(tx, who.id, input.role);
      if (input.role === "member") { endPowers(tx, who.id); tx.checks.add(who.id); }
      const now = userIn(tx, who.id);
      tx.emit("user.updated", { user: now });
      return now;
    });
  },
  deactivate(app, cx, input) {
    const caller = callerOf(cx);
    const out = app.store.write((tx) => {
      const who = userIn(tx, input.user);
      mustBeAbove(caller, who);
      if (who.id === caller.id) throw conflict("You can’t deactivate yourself.").at("user");
      if (who.deactivated_at !== null) return who;
      mustNotBeLast(tx, who);
      return deactivate(tx, who.id);
    });
    app.presence.forget(out.id);
    return out;
  },
  reactivate(app, cx, input) {
    const caller = callerOf(cx);
    return app.store.write((tx) => {
      const who = userIn(tx, input.user);
      mustBeAbove(caller, who);
      if (who.deactivated_at === null) return who;
      setDeactivated(tx, who.id, null);
      const now = userIn(tx, who.id);
      tx.emit("user.updated", { user: now });
      return now;
    });
  },
  reset_link(app, cx, input) {
    const caller = callerOf(cx), { address } = cx.browser, token = secret();
    if (!address) throw invalid("This request doesn’t say at which address people open moot.");
    const expires_at = app.store.write((tx) => {
      const who = userIn(tx, input.user);
      mustBeAbove(caller, who);
      mayReset(who);
      return addReset(tx, hash(token), who.id, caller.id);
    });
    return { url: `${address}/reset#${token}`, expires_at };
  },
  create_bot(app, _, input) {
    const handle = text.handle(input.handle), name = text.name(input.name);
    return app.store.write((tx) => addBot(tx, handle, name));
  },
};
/** Everything of theirs that opens a door ends in the same transaction. */
export function deactivate(tx: Tx, id: number) {
  setDeactivated(tx, id, tx.now);
  endSessions(tx, id);
  endTokensOf(tx, id);
  endPowers(tx, id);
  removeSubscriptionsOf(tx, id);
  revokeInvitesBy(tx, id);
  revokeResetsFor(tx, id);
  const now = userIn(tx, id);
  tx.emit("user.deactivated", { user: now });
  return now;
}
export function mayReset(who: User) {
  if (who.kind === "bot") throw invalid("A bot has no password.").at("user");
  if (who.deactivated_at !== null) throw conflict(`${who.name} is deactivated.`).at("user");
}
export function addBot(tx: Tx, handle: string, name: string) {
  const bot = userIn(tx, addUser(tx, { kind: "bot", handle, name }));
  tx.emit("user.created", { user: bot });
  return bot;
}

export const token: Of<"token"> = {
  create(app, cx, input) {
    const caller = personOf(cx), name = text.name(input.name), secretOf = `moot_${secret()}`;
    const made = app.store.write((tx) => {
      const who = mine(tx, cx, input.user);
      if (who.deactivated_at !== null) throw conflict(`${who.name} is deactivated.`).at("user");
      if (isHookBot(tx, who.id)) throw invalid("A webhook’s bot has no tokens.").at("user");
      return addToken(tx, who.id, name, hash(secretOf), caller.id);
    });
    return { token: made, secret: secretOf };
  },
  list: (app, cx, input) => short(app.store.read((tx) => tokens(tx, mine(tx, cx, input.user).id)), 50),
  revoke(app, cx, { token_id }) {
    app.store.write((tx) => {
      const found = tokenIn(tx, token_id), no = () => notFound("That token doesn’t exist.");
      if (!found) throw no();
      try { mine(tx, cx, found.user_id); } catch { throw no(); }
      endToken(tx, found);
    });
    return {};
  },
};

export const presence: Of<"presence"> = {
  set(app: App, cx, { state }) {
    app.presence.set(personOf(cx).id, state);
    return {};
  },
};
