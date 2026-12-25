/** The operation table. HTTP, OpenAPI, MCP, the CLI and the web app's types all come from its rows. */
import { bool, count, id, type In, list, named, nullable, object, type ObjectSchema, oneOf, opt, or, type Out, ref, type Schema, str, time } from "./schema";
import {
  Boot, Channel, ChannelRef, EventPage, File, Invite, listOf, Me, Member, Membership, Message, MessagePage, Nothing, Notify, Presence, Role, ServerInfo, Session,
  Token, User, UserRef, Webhook, WebhookKind, Workspace,
} from "./types";

export type Kind = "query" | "edit" | "destructive";
/** Who may call it. The handler adds the checks on the thing itself: the channel, the author. */
export type Who = "anyone" | "member" | "admin";
export interface Row<I extends ObjectSchema<any> = ObjectSchema<any>, O extends Schema<any, any> = Schema<any, any>> {
  /** What it does, in a sentence. */
  summary: string;
  /** How to run it on a command line. */
  example: string;
  kind: Kind;
  who: Who;
  mcp: boolean;
  /** The caller must have signed in with a browser: a leaked token must not reach these. */
  session: boolean;
  /** Input fields that the CLI takes without a flag, in order. */
  positional: string[];
  in: I;
  out: O;
}
type More = { mcp?: boolean; session?: boolean; args?: string[] };
const row = (kind: Kind) => <I extends ObjectSchema<any>, O extends Schema<any, any>>(who: Who, summary: string, example: string, input: I, out: O, { mcp = true, session = false, args = [] }: More = {}): Row<I, O> =>
  ({ kind, who, summary, example, in: input, out, mcp, session, positional: args });
const query = row("query"), edit = row("edit"), destructive = row("destructive");

function namedObject<F extends Record<string, Schema<any, any>>>(name: string, fields: F) { return named(name, object(fields)); }
const no = { mcp: false } as const, own = { mcp: false, session: true } as const;
const oneChannel = object({ channel: ChannelRef });
const oneUser = object({ user: UserRef });
const oneMessage = object({ message_id: id("The message.") });
const emoji = object({ message_id: id("The message."), emoji: str("One emoji, such as 🎉.") });
const aLink = str("The part of the link behind `#`.");
const aHandle = str("What people type after `@`: letters, digits, `.`, `_` and `-`.");
const aPassword = str("10 to 200 characters.");
const paged = (most: number) => ({ limit: or(count(`At most ${most}.`), 200), cursor: opt(str("`next_cursor` of the page before.")) });

export const OPS = {
  "server.info": query("anyone", "Name, version and whether setup is needed.", "moot server info", Nothing, ServerInfo),
  "setup.complete": edit("anyone", "Names the workspace and makes its first owner.", 'moot setup complete --token 6Yx… --workspace-name "Harbour Bikes" --handle mia --name "Mia Larsen" --password "ten or more"',
    object({ token: aLink, workspace_name: str(), handle: aHandle, name: str(), password: aPassword }), Me, no),

  "auth.login": edit("anyone", "Signs a browser in.", 'moot auth login --handle mia --password "ten or more"', object({ handle: aHandle, password: str() }), Me, no),
  "auth.logout": edit("member", "Signs this browser out.", "moot auth logout", Nothing, Nothing, own),
  "auth.sessions": query("member", "Where you are signed in.", "moot auth sessions", Nothing, listOf("SessionList", Session), no),
  "auth.revoke_session": destructive("member", "Signs you out somewhere.", "moot auth revoke-session 7", object({ session_id: id() }), Nothing, { ...no, args: ["session_id"] }),
  "auth.change_password": edit("member", "Changes your password, and signs you out everywhere else.", 'moot auth change-password --current "the old one" --new "ten or more"',
    object({ current: str(), new: aPassword }), Nothing, no),
  "auth.reset_password": edit("anyone", "Sets a new password with a reset link.", 'moot auth reset-password --token 6Yx… --password "ten or more"',
    object({ token: aLink, password: aPassword }), namedObject("ResetDone", { handle: str() }), no),

  "invite.create": edit("member", "Makes a link that lets people in.", "moot invite create --days 7 --max-uses 10",
    object({ days: or(count("How long it works: 1 to 30."), 7), max_uses: or(count("For how many people: 1 to 100."), 10) }), namedObject("NewInvite", { invite: Invite, url: str("Shown this once.") }), own),
  "invite.list": query("member", "The invites that still work: yours, or everyone's when you are an admin.", "moot invite list", Nothing, listOf("InviteList", Invite)),
  "invite.revoke": destructive("member", "Cancels an invite: nobody can join with it any more.", "moot invite revoke 12", object({ invite_id: id() }), Nothing, { args: ["invite_id"] }),
  "invite.show": query("anyone", "What an invite link is for.", "moot invite show --token 6Yx…", object({ token: aLink }),
    namedObject("InviteShown", { workspace_name: str(), invited_by: nullable(str()), expires_at: time() }), no),
  "invite.accept": edit("anyone", "Makes an account with an invite link, and signs this browser in to it.", 'moot invite accept --token 6Yx… --handle ben --name "Ben Okafor" --password "ten or more"',
    object({ token: aLink, handle: aHandle, name: str(), password: aPassword }), Me, no),

  "client.boot": query("member", "Who you are, everyone, and your channels, as they are at one moment.", "moot client boot", Nothing, Boot),
  "event.list": query("member", "What happened after a `seq`. Without `since`: the place to start from.", "moot event list --since 812",
    object({ since: opt(id("The `seq` of the last answer.")), limit: or(count("At most 500."), 100) }), EventPage),

  "workspace.update": edit("admin", "Gives the workspace another name.", 'moot workspace update "Harbour Bikes"', object({ name: str() }), Workspace, { args: ["name"] }),

  "user.list": query("member", "Everyone who has or had an account, bots too.", "moot user list", object(paged(1000)), listOf("UserList", User)),
  "user.show": query("member", "One person or bot.", "moot user show mia", oneUser, User, { args: ["user"] }),
  "user.update": edit("member", "Changes your name, handle, picture, status or level. An admin can change a bot's.", 'moot user update --status "At the workshop"',
    object({ name: opt(str()), handle: opt(aHandle), status: opt(str("Empty clears it.")), avatar: opt(id("The id of an uploaded picture.")), remove_avatar: or(bool(), false),
      notify: opt(Notify), user: opt(ref("A bot. Left out: you.")) }), Me),
  "user.set_role": edit("admin", "Makes someone an owner, an admin or a member.", "moot user set-role ben admin", object({ user: UserRef, role: Role }), User, { ...own, args: ["user", "role"] }),
  "user.deactivate": destructive("admin", "Signs someone out everywhere and keeps them out. What they wrote stays.", "moot user deactivate ben", oneUser, User, { ...no, args: ["user"] }),
  "user.reactivate": edit("admin", "Lets someone back in.", "moot user reactivate ben", oneUser, User, { ...no, args: ["user"] }),
  "user.reset_link": edit("admin", "Makes a link with which someone sets a new password.", "moot user reset-link ben", oneUser,
    namedObject("ResetLink", { url: str("Shown this once."), expires_at: time() }), { ...own, args: ["user"] }),
  "user.create_bot": edit("admin", "Makes an account for a program.", 'moot user create-bot deploy-bot "Deploy bot"', object({ handle: aHandle, name: str() }), User, { ...no, args: ["handle", "name"] }),

  "token.create": edit("member", "Makes an access token for the CLI, a script or an agent.", 'moot token create "My laptop"',
    object({ name: str(), user: opt(ref("A bot. Left out: you.")) }), namedObject("NewToken", { token: Token, secret: str("Shown this once.") }), { ...own, args: ["name"] }),
  "token.list": query("member", "Your access tokens, or a bot's.", "moot token list", object({ user: opt(ref("A bot. Left out: you.")) }), listOf("TokenList", Token), no),
  "token.revoke": destructive("member", "Ends an access token.", "moot token revoke 4", object({ token_id: id() }), Nothing, { ...no, args: ["token_id"] }),

  "channel.create": edit("member", "Makes a channel, with you in it.", 'moot channel create plans --topic "What we build next"',
    object({ name: str(), kind: or(oneOf(["public", "private"]), "public"), topic: or(str(), "") }), Channel, { args: ["name"] }),
  "channel.list": query("member", "Every public channel, and the private ones you are in.", "moot channel list", object({ archived: or(bool("The archived ones too."), false), ...paged(1000) }), listOf("ChannelList", Channel)),
  "channel.show": query("member", "One channel.", "moot channel show plans", oneChannel, Channel, { args: ["channel"] }),
  "channel.update": edit("member", "Changes the name of a channel, or its topic.", "moot channel update plans --name roadmap",
    object({ channel: ChannelRef, name: opt(str()), topic: opt(str("Empty clears it.")) }), Channel, { args: ["channel"] }),
  "channel.archive": destructive("member", "Closes a channel: nobody can write in it, and everyone who could read it still can.", "moot channel archive plans", oneChannel, Channel, { args: ["channel"] }),
  "channel.unarchive": edit("admin", "Opens an archived channel again.", "moot channel unarchive plans", oneChannel, Channel, { args: ["channel"] }),
  "channel.join": edit("member", "Puts you in a public channel.", "moot channel join plans", oneChannel, Channel, { args: ["channel"] }),
  "channel.leave": edit("member", "Takes you out of a channel.", "moot channel leave plans", oneChannel, Nothing, { args: ["channel"] }),
  "channel.members": query("member", "Who is in a channel.", "moot channel members general", object({ channel: ChannelRef, ...paged(1000) }), listOf("MemberList", Member), { args: ["channel"] }),
  "channel.add_member": edit("member", "Puts someone in a channel that you are in.", "moot channel add-member plans ben", object({ channel: ChannelRef, user: UserRef }), Member, { args: ["channel", "user"] }),
  "channel.remove_member": destructive("member", "Takes someone out of a channel.", "moot channel remove-member plans ben", object({ channel: ChannelRef, user: UserRef }), Nothing, { args: ["channel", "user"] }),
  "channel.mark_read": edit("member", "Marks a channel read, up to a message.", "moot channel mark-read plans", object({ channel: ChannelRef, message_id: opt(id("Left out: the newest.")) }), Membership, { args: ["channel"] }),
  "channel.set_notify": edit("member", "What a channel notifies you about. Without a level: the same as everywhere.", "moot channel set-notify plans none", object({ channel: ChannelRef, notify: opt(Notify) }), Membership, { args: ["channel", "notify"] }),

  "dm.open": edit("member", "Opens the direct message with these people.", "moot dm open ben priya", object({ users: list(UserRef) }), Channel, { args: ["users"] }),

  "message.send": edit("member", "Writes a message in a channel that you are in.", 'moot message send --channel plans "The new rack is in."',
    object({ channel: ChannelRef, text: or(str("Markdown. May be empty with files."), ""), thread: opt(id("A message: reply in its thread.")), files: or(list(id()), []), nonce: opt(str("Makes a retry safe: the same nonce sends once.")) }), Message, { args: ["text"] }),
  "message.list": query("member", "The newest messages of a channel, or those around, before or after one of them.", "moot message list --channel plans --limit 20",
    object({ channel: ChannelRef, thread: opt(id("Only the replies to this message.")), before: opt(id()), after: opt(id()), around: opt(id()), limit: or(count("At most 200."), 50) }), MessagePage),
  "message.show": query("member", "One message.", "moot message show 4210", oneMessage, Message, { args: ["message_id"] }),
  "message.edit": edit("member", "Changes the text of your own message.", 'moot message edit 4210 "The new rack is in, at last."', object({ message_id: id("The message."), text: str("Markdown.") }), Message, { args: ["message_id", "text"] }),
  "message.delete": destructive("member", "Deletes a message: yours, or anyone's when you are an admin.", "moot message delete 4210", oneMessage, Nothing, { args: ["message_id"] }),
  "message.react": edit("member", "Adds your reaction to a message.", "moot message react 4210 🎉", emoji, Message, { args: ["message_id", "emoji"] }),
  "message.unreact": edit("member", "Takes your reaction away.", "moot message unreact 4210 🎉", emoji, Message, { args: ["message_id", "emoji"] }),

  "search.messages": query("member", "Finds messages by their words, in every channel you can read.", "moot search messages rack --author ben",
    object({ query: str('Words, or "words in a row" between quotes.'), channel: opt(ChannelRef), author: opt(UserRef), from: opt(time("From this time.")), to: opt(time("Before this time.")),
      limit: or(count("At most 100."), 20), cursor: opt(str("`next_cursor` of the page before.")) }), listOf("MessageList", Message), { args: ["query"] }),

  "file.show": query("member", "Name, type and size of a file.", "moot file show 12", object({ file_id: id() }), File, { args: ["file_id"] }),
  "file.delete": destructive("member", "Deletes a file: yours, or anyone's when you are an admin.", "moot file delete 12", object({ file_id: id() }), Nothing, { args: ["file_id"] }),

  "typing.start": edit("member", "Tells the others in a channel that you are writing.", "moot typing start plans", oneChannel, Nothing, { ...no, args: ["channel"] }),
  "presence.set": edit("member", "Says whether you are here.", "moot presence set away", object({ state: Presence }), Nothing, { ...no, args: ["state"] }),

  "push.key": query("member", "The server's public key for Web Push.", "moot push key", Nothing, namedObject("PushKey", { key: str("base64url") }), no),
  "push.subscribe": edit("member", "Sends notifications to this browser.", "moot push subscribe --endpoint https://… --p256dh BPc… --auth 8Lk…", object({ endpoint: str(), p256dh: str(), auth: str() }), Nothing, own),
  "push.unsubscribe": edit("member", "Stops notifications to a browser.", "moot push unsubscribe --endpoint https://…", object({ endpoint: str() }), Nothing, no),

  "webhook.create": edit("admin", "Lets another tool post into a channel, or tells one what happens.", 'moot webhook create incoming --name "Deploys" --channel deploys',
    object({ kind: WebhookKind, name: opt(str()), channel: opt(ChannelRef), url: opt(str("Outgoing: where events go.")) }),
    namedObject("NewWebhook", { webhook: Webhook, url: nullable(str("Incoming: where to post. Shown this once.")), secret: nullable(str("Outgoing: the signing key. Shown this once.")) }), { ...own, args: ["kind"] }),
  "webhook.list": query("admin", "Every webhook.", "moot webhook list", Nothing, listOf("WebhookList", Webhook), no),
  "webhook.delete": destructive("admin", "Ends a webhook.", "moot webhook delete 3", object({ webhook_id: id() }), Nothing, { ...no, args: ["webhook_id"] }),
} satisfies Record<string, Row<any, any>>;

export type Op = keyof typeof OPS;
/** What a client sends. */
export type Input<O extends Op> = In<(typeof OPS)[O]["in"]>;
/** What a handler gets: checked, with every default filled in. */
export type Parsed<O extends Op> = Out<(typeof OPS)[O]["in"]>;
export type Output<O extends Op> = Out<(typeof OPS)[O]["out"]>;
export const opIds = Object.keys(OPS) as Op[];
export const isOp = (name: string): name is Op => Object.hasOwn(OPS, name);
