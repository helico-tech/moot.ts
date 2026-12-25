import type { Of } from "./index";
import { callerOf, checkPassword, hash, hashPassword, personOf, secret, sessionOf } from "../auth";
import { conflict, Fail, forbidden, invalid, notFound } from "../fail";
import type { Tx } from "../store";
import { addChannel, channel } from "../store/channels";
import { addSession, addUser, countUse, endSession, endSessions, endTokensOf, hasUsers, isSetupLink, link, lockById, lockOf, me, nameWorkspace, removeSetupLinks, sessions, setPassword, stillFits, workspace } from "../store/people";
import * as text from "../text";
import { enter } from "./channel";
import { short } from "./page";

const wrong = () => new Fail("unauthorized", "That handle and password don’t match.");

export const auth: Of<"auth"> = {
  async login(app, cx, input) {
    text.typedPassword(input.password);
    const lock = app.store.read((tx) => lockOf(tx, text.handleOrNone(input.handle)));
    const fits = await checkPassword(input.password, lock?.password_hash);
    if (!lock || !fits) throw wrong();
    if (lock.deactivated_at !== null) throw forbidden("This account is deactivated. Ask an admin.");
    const session = secret();
    const out = app.store.write((tx) => {
      if (!stillFits(tx, lock)) throw wrong(); // checking the password took a while
      addSession(tx, lock.id, hash(session), cx.browser.userAgent);
      return me(tx, lock.id);
    });
    cx.browser.keep(session);
    return out;
  },
  logout(app, cx) {
    const { id } = callerOf(cx), session = sessionOf(cx);
    app.store.write((tx) => endSession(tx, id, session));
    cx.browser.forget();
    return {};
  },
  sessions(app, cx) {
    const { id, key } = callerOf(cx);
    return short(app.store.read((tx) => sessions(tx, id, key.kind === "session" ? key.id : undefined)), 50);
  },
  revoke_session(app, cx, { session_id }) {
    const { id, key } = callerOf(cx);
    app.store.write((tx) => endSession(tx, id, session_id));
    if (key.kind === "session" && key.id === session_id) cx.browser.forget();
    return {};
  },
  async change_password(app, cx, input) {
    const { id, key } = personOf(cx);
    text.typedPassword(input.current, "current");
    text.newPassword(input.new, "new");
    const lock = app.store.read((tx) => lockById(tx, id)), no = () => invalid("That’s not your current password.").at("current");
    if (!lock || !(await checkPassword(input.current, lock.password_hash))) throw no();
    const password = await hashPassword(input.new);
    app.store.write((tx) => {
      if (!stillFits(tx, lock)) throw no();
      setPassword(tx, id, password);
      endSessions(tx, id, key.kind === "session" ? key.id : 0);
    });
    return {};
  },
  async reset_password(app, _, input) {
    text.newPassword(input.password);
    const token = hash(input.token);
    app.store.read((tx) => link(tx, "reset", token)); // before the password is hashed, so that junk costs no hash
    const password = await hashPassword(input.password);
    return app.store.write((tx) => {
      const { id, user_id } = link(tx, "reset", token);
      countUse(tx, id);
      setPassword(tx, user_id!, password);
      endSessions(tx, user_id!);
      endTokensOf(tx, user_id!);
      return { handle: me(tx, user_id!).user.handle };
    });
  },
};

/** Whether there is something to set up, and this is the link for it. */
function check(tx: Tx, token: Uint8Array) {
  if (hasUsers(tx)) throw conflict("moot is already set up.");
  if (!isSetupLink(tx, token)) throw notFound("This setup link doesn’t work.");
}
export const setup: Of<"setup"> = {
  async complete(app, cx, input) {
    const called = text.name(input.workspace_name, "workspace_name"), name = text.name(input.name), handle = text.handle(input.handle), token = hash(input.token);
    text.newPassword(input.password);
    app.store.read((tx) => check(tx, token));
    const password = await hashPassword(input.password), session = secret();
    const out = app.store.write((tx) => {
      check(tx, token);
      const id = addUser(tx, { kind: "human", handle, name, role: "owner", password }), general = addChannel(tx, "public", "general", "", id);
      nameWorkspace(tx, called, general);
      removeSetupLinks(tx);
      addSession(tx, id, hash(session), cx.browser.userAgent);
      const mine = me(tx, id);
      tx.emit("workspace.updated", { workspace: workspace(tx) });
      tx.emit("user.created", { user: mine.user });
      tx.emit("channel.created", { channel: channel(tx, general) });
      enter(tx, general, id, id);
      return mine;
    });
    cx.browser.keep(session);
    return out;
  },
};
