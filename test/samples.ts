/** One valid input for every operation, and a server that has what they name. The tests that go through the whole table use them. */
import type { Input, Op } from "../src/api/ops";
import { hash } from "../src/server/auth";
import { addIncoming } from "../src/server/store/events";
import { addInvite, addReset } from "../src/server/store/people";
import { type Client, NOW, PASSWORD, type TestServer } from "./server";

/** What the links end in: no secret looks like this. */
export const LINK = "a-made-up-link", RESET = "a-made-up-reset";
/** The keys of the browser in RFC 8291, appendix A. */
export const KEYS = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };

/** Ada owns it, Ben is a member and Robot a bot. Of everything that a sample names there is one, with the id 1. */
export async function furnish(server: TestServer): Promise<{ ada: Client; ben: Client; robot: Client }> {
  const ada = server.person("ada"), ben = server.person("ben"), robot = server.bot("robot", ada);
  await ada.call("channel.create", { name: "plans" });
  await ada.call("message.send", { channel: "plans", text: "The first one" });
  await ada.upload("rack.txt", "a rack");
  server.app.store.write((tx) => {
    addInvite(tx, hash(LINK), ada.id, NOW + 86_400_000, 5);
    addReset(tx, hash(RESET), ben.id, ada.id);
    addIncoming(tx, "Deploys", 1, robot.id, hash(LINK), ada.id);
  });
  return { ada, ben, robot };
}

/** A new operation without a line here does not compile. All of them work for Ada, but `setup.complete`: moot is set up already. */
export const SAMPLES: { [O in Op]: Input<O> } = {
  "server.info": {},
  "setup.complete": { token: LINK, workspace_name: "Harbour Bikes", handle: "mia", name: "Mia Larsen", password: PASSWORD },

  "auth.login": { handle: "ada", password: PASSWORD },
  "auth.logout": {},
  "auth.sessions": {},
  "auth.revoke_session": { session_id: 1 },
  "auth.change_password": { current: PASSWORD, new: "another ten or more" },
  "auth.reset_password": { token: RESET, password: PASSWORD },

  "invite.create": { days: 1, max_uses: 1 },
  "invite.list": {},
  "invite.revoke": { invite_id: 1 },
  "invite.show": { token: LINK },
  "invite.accept": { token: LINK, handle: "cara", name: "Cara Lind", password: PASSWORD },

  "client.boot": {},
  "event.list": { since: 1, limit: 2 },

  "workspace.update": { name: "Harbour Boats" },

  "user.list": { limit: 2, cursor: "1" },
  "user.show": { user: "@ben" },
  "user.update": { name: "Ada Vos", handle: "ada", status: "At the workshop", notify: "all" },
  "user.set_role": { user: "ben", role: "admin" },
  "user.deactivate": { user: "ben" },
  "user.reactivate": { user: "ben" },
  "user.reset_link": { user: "ben" },
  "user.create_bot": { handle: "deploy-bot", name: "Deploy bot" },

  "token.create": { name: "My laptop" },
  "token.list": { user: "robot" },
  "token.revoke": { token_id: 1 },

  "channel.create": { name: "roadmap", kind: "private", topic: "What comes next" },
  "channel.list": { archived: true, limit: 2, cursor: "1" },
  "channel.show": { channel: "#plans" },
  "channel.update": { channel: "plans", name: "ideas", topic: "What we build next" },
  "channel.archive": { channel: "plans" },
  "channel.unarchive": { channel: "plans" },
  "channel.join": { channel: "plans" },
  "channel.leave": { channel: "plans" },
  "channel.members": { channel: 1, limit: 2, cursor: "1" },
  "channel.add_member": { channel: "plans", user: "ben" },
  "channel.remove_member": { channel: "plans", user: "ben" },
  "channel.mark_read": { channel: "plans", message_id: 1 },
  "channel.set_notify": { channel: "plans", notify: "none" },

  "dm.open": { users: ["ben", "@robot"] },

  "message.send": { channel: "plans", text: "Hello", thread: 1, files: [1], nonce: "one" },
  "message.list": { channel: "plans", around: 1, limit: 2 },
  "message.show": { message_id: 1 },
  "message.edit": { message_id: 1, text: "Another one" },
  "message.delete": { message_id: 1 },
  "message.react": { message_id: 1, emoji: "🎉" },
  "message.unreact": { message_id: 1, emoji: "🎉" },

  "search.messages": { query: "first", channel: "plans", author: "ada", from: NOW - 1, to: NOW + 1, limit: 2, cursor: "9" },

  "file.show": { file_id: 1 },
  "file.delete": { file_id: 1 },

  "typing.start": { channel: "plans" },
  "presence.set": { state: "active" },

  "push.key": {},
  "push.subscribe": { endpoint: "https://fcm.googleapis.com/fcm/send/made-up", ...KEYS },
  "push.unsubscribe": { endpoint: "https://fcm.googleapis.com/fcm/send/made-up" },

  "webhook.create": { kind: "incoming", name: "Builds", channel: "plans" },
  "webhook.list": {},
  "webhook.delete": { webhook_id: 1 },
};
