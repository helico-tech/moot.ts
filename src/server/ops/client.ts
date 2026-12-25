/** What a client starts with, the events for one that cannot hold a socket, and the small nouns. */
import type { Of } from "./index";
import type { Event } from "../../api/types";
import { version } from "../../version";
import { callerOf, personOf, sessionOf } from "../auth";
import { invalid } from "../fail";
import { isKeys, isPushService } from "../push";
import { channelsOf } from "../store/channels";
import { eventsAfter, inRange, newestSeq } from "../store/events";
import { addSubscription, hasUsers, me, nameWorkspace, removeSubscription, users, workspace as workspaceIn, workspaceName } from "../store/people";
import * as text from "../text";
import { limitOf } from "./page";

export const server: Of<"server"> = {
  info: (app) => app.store.read((tx) => ({ name: workspaceName(tx), version, needs_setup: !hasUsers(tx), min_password: text.MIN_PASSWORD })),
};
export const client: Of<"client"> = {
  boot(app, cx) {
    const { id } = callerOf(cx);
    return app.store.read((tx) => ({
      me: me(tx, id), workspace: workspaceIn(tx), users: users(tx), channels: channelsOf(tx, id), active_user_ids: app.presence.active(), seq: newestSeq(tx),
      version, max_message: text.MAX_MESSAGE, max_upload: app.maxUpload,
    }));
  },
};
export const event: Of<"event"> = {
  list(app, cx, { since, limit }) {
    const { id } = callerOf(cx), most = limitOf(limit, 500);
    return app.store.read((tx) => {
      const newest = newestSeq(tx), none = { items: [], count: 0, limit: most, truncated: false, seq: newest };
      if (since === undefined) return { ...none, reset: false };
      if (!inRange(tx, since)) return { ...none, reset: true };
      const rows = eventsAfter(tx, id, since, most + 1), truncated = rows.length > most, page = rows.slice(0, most);
      // As it was stored: an event of an older version may have another shape.
      const items = page.map(({ seq, type, at, payload }) => ({ seq, type, at, data: JSON.parse(payload) as unknown }) as Event);
      return { items, count: items.length, limit: most, truncated, seq: truncated ? page.at(-1)!.seq : newest, reset: false };
    });
  },
};
export const workspace: Of<"workspace"> = {
  update(app, _, input) {
    const name = text.name(input.name);
    return app.store.write((tx) => {
      if (workspaceIn(tx).name === name) return workspaceIn(tx);
      nameWorkspace(tx, name);
      const now = workspaceIn(tx);
      tx.emit("workspace.updated", { workspace: now });
      return now;
    });
  },
};
export const push: Of<"push"> = {
  key: (app) => ({ key: app.push.key }),
  subscribe(app, cx, input) {
    const { id } = personOf(cx), session = sessionOf(cx);
    if (!isPushService(input.endpoint)) throw invalid("That is not a push service that moot knows.").at("endpoint");
    if (!isKeys(input)) throw invalid("Those are not the keys of a browser.").at("p256dh");
    app.store.write((tx) => addSubscription(tx, id, session, input));
    return {};
  },
  unsubscribe(app, cx, { endpoint }) {
    const { id } = callerOf(cx);
    app.store.write((tx) => removeSubscription(tx, endpoint, id));
    return {};
  },
};
