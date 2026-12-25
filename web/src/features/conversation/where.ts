import { useMemo } from "react";
import type { Schema } from "@/api/client";
import type { Boot } from "@/api/events";
import { isAdmin } from "@/app/boot";
import type { Channel } from "./channels";

export type User = Schema<"User">;

/** Where a message is shown, and what one may do with it there. It stays the same object while that does, so that a `Message` is drawn again only for itself. */
export type Where = {
  channel: number;
  kind: Channel["kind"];
  /** The thread whose pane it is in, or null in the conversation. */
  thread: number | null;
  me: number;
  admin: boolean;
  /** Whether one can write there: one is in it, and it is not archived. */
  open: boolean;
  users: ReadonlyMap<number, User>;
};

/** For the `Message`s of a conversation, or of the thread under `thread`. */
export function useWhere({ id: channel, kind, me: place, archived_at }: Channel, boot: Boot, thread: number | null = null): Where {
  const me = boot.me.user.id, admin = isAdmin(boot), open = !!place && archived_at === null;
  const users = useMemo(() => new Map(boot.users.map((user) => [user.id, user])), [boot.users]);
  return useMemo(() => ({ channel, kind, thread, me, admin, open, users }), [channel, kind, thread, me, admin, open, users]);
}

/** The one with this id. Everybody is in there; this is for a page that is older than the message. */
export const userOf = ({ users }: Where, id: number): Pick<User, "id" | "name" | "kind" | "avatar_url"> => users.get(id) ?? { id, name: "Somebody", kind: "human", avatar_url: null };

/** The address of a message: in its thread when it is an answer. */
export const addressOf = ({ id, channel_id, thread_id }: Schema<"Message">) => `/c/${channel_id}${thread_id === null ? "" : `/t/${thread_id}`}?m=${id}`;
