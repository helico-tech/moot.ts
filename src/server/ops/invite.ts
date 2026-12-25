import type { Of } from "./index";
import { callerOf, type Cx, hash, hashPassword, isAdmin, personOf, secret } from "../auth";
import { conflict, invalid } from "../fail";
import { addInvite, addSession, addUser, countUse, generalId, isTaken, link, me, openInvites, revokeInvite, user, workspaceName } from "../store/people";
import * as text from "../text";
import { enter } from "./channel";
import { short } from "./page";

/** How many can be open at the same time. */
const MOST = 100;
/** Whose invites somebody sees and may cancel: their own; an admin everyone's. */
const whose = (cx: Cx) => { const caller = callerOf(cx); return isAdmin(caller) ? undefined : caller.id; };

export const invite: Of<"invite"> = {
  create(app, cx, { days, max_uses }) {
    const { id } = personOf(cx), { address } = cx.browser;
    if (days < 1 || days > 30) throw invalid("Choose 1 to 30 days.").at("days");
    if (max_uses < 1 || max_uses > 100) throw invalid("Choose 1 to 100 people.").at("max_uses");
    if (!address) throw invalid("This request doesn’t say at which address people open moot.");
    const token = secret();
    const made = app.store.write((tx) => {
      if (openInvites(tx, undefined).length >= MOST) throw conflict(`There are already ${MOST} open invites. Revoke one first.`);
      return addInvite(tx, hash(token), id, tx.now + days * 86_400_000, max_uses);
    });
    return { invite: made, url: `${address}/invite#${token}` };
  },
  list: (app, cx) => short(app.store.read((tx) => openInvites(tx, whose(cx))), MOST),
  revoke(app, cx, { invite_id }) {
    app.store.write((tx) => revokeInvite(tx, invite_id, whose(cx)));
    return {};
  },
  show: (app, _, { token }) => app.store.read((tx) => {
    const { created_by, expires_at } = link(tx, "invite", hash(token));
    return { workspace_name: workspaceName(tx) ?? "", invited_by: created_by === null ? null : user(tx, created_by).name, expires_at };
  }),
  async accept(app, cx, input) {
    const name = text.name(input.name), handle = text.handle(input.handle), token = hash(input.token);
    text.newPassword(input.password);
    app.store.read((tx) => { // before the password is hashed, so that junk costs no hash
      link(tx, "invite", token);
      if (isTaken(tx, handle)) throw conflict("That handle is taken.").at("handle");
    });
    const password = await hashPassword(input.password), session = secret();
    const out = app.store.write((tx) => {
      const { id: used } = link(tx, "invite", token), id = addUser(tx, { kind: "human", handle, name, password }); // somebody else may have had the last use, or the handle
      countUse(tx, used);
      addSession(tx, id, hash(session), cx.browser.userAgent);
      const mine = me(tx, id);
      tx.emit("user.created", { user: mine.user });
      enter(tx, generalId(tx)!, id, id);
      return mine;
    });
    cx.browser.keep(session);
    return out;
  },
};
