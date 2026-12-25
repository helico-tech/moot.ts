/** What the API speaks of. Section 3 of docs/design/contract.md. */
import { bool, count, id, list, literal, named, nullable, object, oneOf, opt, type Out, ref, type Schema, size, str, time, union } from "./schema";

export const Nothing = named("Nothing", object({}, { description: "An input or an output without fields." }));

export const Role = named("Role", oneOf(["owner", "admin", "member"]));
export const UserKind = named("UserKind", oneOf(["human", "bot"]));
export const ChannelKind = named("ChannelKind", oneOf(["public", "private", "dm"]));
export const Notify = named("Notify", oneOf(["all", "mentions", "none"]));
export const Presence = named("Presence", oneOf(["active", "away"]));
export const WebhookKind = named("WebhookKind", oneOf(["incoming", "outgoing"]));
export const ChannelRef = ref("An id, a name or `#name`.");
export const UserRef = ref("An id, a handle or `@handle`.");

export const ERRORS = {
  invalid: { status: 400, exit: 2 }, unauthorized: { status: 401, exit: 3 }, forbidden: { status: 403, exit: 3 },
  not_found: { status: 404, exit: 4 }, conflict: { status: 409, exit: 5 }, gone: { status: 410, exit: 4 },
  too_large: { status: 413, exit: 2 }, rate_limited: { status: 429, exit: 6 }, internal: { status: 500, exit: 1 },
  unavailable: { status: 503, exit: 6 },
} as const;
export type ErrorCode = keyof typeof ERRORS;
export const ApiError = named("ApiError", object({
  code: named("ErrorCode", oneOf(Object.keys(ERRORS) as [ErrorCode, ...ErrorCode[]])),
  message: str("One plain sentence for a person."),
  field: nullable(str("The input at fault.")),
  retry_after: nullable(count("Whole seconds, for `rate_limited` only.")),
}));
export const ErrorBody = named("ErrorBody", object({ error: ApiError }));

export const listOf = <T, I>(name: string, item: Schema<T, I>) => named(name, object({
  items: list(item), count: count(), limit: count(), truncated: bool("More exist."), next_cursor: nullable(str("Send it back as `cursor` for the next page.")),
}));

export const ServerInfo = named("ServerInfo", object({ name: nullable(str("null until setup.")), version: str(), needs_setup: bool(), min_password: count() }));
export const Workspace = named("Workspace", object({ name: str(), general_id: id(), created_at: time() }));
export const User = named("User", object({
  id: id(), kind: UserKind, handle: str(), name: str(), role: Role, status: str("Empty when not set."),
  avatar_url: nullable(str()), created_at: time(), deactivated_at: nullable(time()),
}));
export const Me = named("Me", object({ user: User, notify: Notify }));
export const Membership = named("Membership", object({
  channel_id: id(), last_read_id: id(), notify: nullable(Notify), unread_count: count("100 means 100 or more."), mention_count: count("100 means 100 or more."),
  unread_thread_ids: list(id()), counted_to: id("The newest message of the channel when these counts were made."),
}));
export const Channel = named("Channel", object({
  id: id(), kind: ChannelKind, name: nullable(str("null for a direct message.")), topic: str(), created_by: id(), created_at: time(), archived_at: nullable(time()),
  member_count: count(), member_ids: nullable(list(id("Direct messages only."))), last_message_id: nullable(id()), last_message_at: nullable(time()),
  me: opt(nullable(Membership)),
}));
export const Member = named("Member", object({ user_id: id(), joined_at: time() }));
export const File = named("File", object({
  id: id(), user_id: id(), message_id: nullable(id()), name: str(), type: str(), size: size(), width: nullable(count()), height: nullable(count()), url: str(), created_at: time(),
}));
export const Reaction = named("Reaction", object({ emoji: str(), user_ids: list(id()) }));
export const ThreadState = named("ThreadState", object({ id: id("The root message."), reply_count: count(), last_reply_at: nullable(time()), reply_user_ids: list(id()) }));
export const Message = named("Message", object({
  id: id(), channel_id: id(), user_id: id(), text: str("Markdown. Empty when deleted."), thread_id: nullable(id()), nonce: nullable(str()),
  created_at: time(), edited_at: nullable(time()), deleted_at: nullable(time()), reply_count: count(), last_reply_at: nullable(time()), reply_user_ids: list(id()),
  files: list(File), reactions: list(Reaction), mentions: list(id("Members named in the text.")), notifies: list(id("Everyone this message is for.")),
}));
export const Session = named("Session", object({ id: id(), user_agent: str(), created_at: time(), last_used_at: time(), current: bool() }));
export const Invite = named("Invite", object({ id: id(), created_by: nullable(id()), created_at: time(), expires_at: time(), max_uses: count(), uses: count() }));
export const Token = named("Token", object({ id: id(), user_id: id(), name: str(), created_by: id(), created_at: time(), last_used_at: nullable(time()) }));
export const Webhook = named("Webhook", object({
  id: id(), kind: WebhookKind, name: str(), channel_id: nullable(id()), user_id: nullable(id()), url: nullable(str()), created_by: id(), created_at: time(),
}));

const inMessage = object({ message: Message, thread: nullable(ThreadState) });
const inReaction = object({ channel_id: id(), message_id: id(), emoji: str(), user_id: id() });
const inChannel = object({ channel: Channel });
const inMember = object({ channel: Channel, user_id: id(), by_id: id() });
const inUser = object({ user: User });
/** Every event and its data. The first group is stored; the rest goes to open sockets only. */
export const EVENTS = {
  "message.created": inMessage, "message.updated": inMessage, "message.deleted": inMessage,
  "reaction.added": inReaction, "reaction.removed": inReaction,
  "channel.created": inChannel, "channel.updated": inChannel, "channel.archived": inChannel, "channel.unarchived": inChannel,
  "member.joined": inMember, "member.left": inMember,
  "user.created": inUser, "user.updated": inUser, "user.deactivated": inUser,
  "workspace.updated": object({ workspace: Workspace }),
  "read.updated": object({ membership: Membership }),
  "notify.updated": object({ notify: Notify, membership: nullable(Membership) }),
  typing: object({ channel_id: id(), user_id: id() }),
  presence: object({ active_user_ids: list(id()) }),
  ping: object({ version: str() }),
  reset: object({}),
} as const;
export type EventType = keyof typeof EVENTS;
export type EventData<T extends EventType> = Out<(typeof EVENTS)[T]>;
/** `seq` is there for stored events and for `ping`. */
export type Event = { [T in EventType]: { seq?: number | null; type: T; at: number; data: EventData<T> } }[EventType];
export const Event = named("Event", union(...Object.entries(EVENTS).map(([type, data]) =>
  object({ seq: opt(nullable(id())), type: literal(type), at: time(), data: data as Schema })))) as unknown as Schema<Event>;

export const Boot = named("Boot", object({
  me: Me, workspace: Workspace, users: list(User), channels: list(Channel), active_user_ids: list(id()), seq: id("Open the stream with this as `since`."),
  version: str(), max_message: count("Characters."), max_upload: size("Bytes."),
}));
export const MessagePage = named("MessagePage", object({
  items: list(Message), count: count(), limit: count(), truncated: bool(), has_older: bool(), has_newer: bool(), root: nullable(Message),
}));
export const EventPage = named("EventPage", object({ items: list(Event), count: count(), limit: count(), truncated: bool(), seq: id("The next `since`."), reset: bool("Call client.boot.") }));

export type Role = Out<typeof Role>;
export type Notify = Out<typeof Notify>;
export type Presence = Out<typeof Presence>;
export type ApiErrorBody = Out<typeof ApiError>;
export type ServerInfo = Out<typeof ServerInfo>;
export type Workspace = Out<typeof Workspace>;
export type User = Out<typeof User>;
export type Me = Out<typeof Me>;
export type Membership = Out<typeof Membership>;
export type Channel = Out<typeof Channel>;
export type Member = Out<typeof Member>;
export type File = Out<typeof File>;
export type Reaction = Out<typeof Reaction>;
export type ThreadState = Out<typeof ThreadState>;
export type Message = Out<typeof Message>;
export type Session = Out<typeof Session>;
export type Invite = Out<typeof Invite>;
export type Token = Out<typeof Token>;
export type Webhook = Out<typeof Webhook>;
export type Boot = Out<typeof Boot>;
export type MessagePage = Out<typeof MessagePage>;
export type EventPage = Out<typeof EventPage>;
export type List<T> = { items: T[]; count: number; limit: number; truncated: boolean; next_cursor: string | null };

/** The types by name, for the web app: `Schema<"Channel">`. */
export interface Types {
  ApiError: ApiErrorBody; ErrorBody: { error: ApiErrorBody }; ServerInfo: ServerInfo; Workspace: Workspace; User: User; Me: Me; Membership: Membership;
  Channel: Channel; Member: Member; File: File; Reaction: Reaction; ThreadState: ThreadState; Message: Message; Session: Session; Invite: Invite;
  Token: Token; Webhook: Webhook; Event: Event; Boot: Boot; MessagePage: MessagePage; EventPage: EventPage; Role: Role; Notify: Notify;
}
