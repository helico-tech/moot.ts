/** Links that whoever runs the server makes on its command line. The token stands behind `#`: a browser sends it to nobody. */
import { hash, secret } from "./auth";
import type { Store } from "./store";
import { addReset, addSetupLink, hasUsers, user } from "./store/people";
import { mayReset } from "./ops/user";

/** The one setup link that works. Nothing when somebody has an account: then there is nothing to set up. */
export function newSetupLink(store: Store, home: string) {
  const token = secret();
  return store.write((tx) => { if (hasUsers(tx)) return false; addSetupLink(tx, hash(token)); return true; }) ? `${home}/setup#${token}` : undefined;
}
export function newResetLink(store: Store, home: string, handle: string) {
  const token = secret();
  store.write((tx) => { const who = user(tx, handle); mayReset(who); addReset(tx, hash(token), who.id, null); });
  return `${home}/reset#${token}`;
}
