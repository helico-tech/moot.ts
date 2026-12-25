import type { Schema } from "@/api/client";
import type { Boot } from "@/api/events";
import { useBoot } from "@/app/boot";
import type { Choice } from "@/components/ui/combobox";

type User = Schema<"User">;
type Channel = Schema<"Channel">;

/** The others in a direct message, in the order of the server. In your notes to yourself: you. */
export function othersIn({ member_ids }: Channel, { users, me }: Boot): User[] {
  const others = (member_ids ?? []).filter((id) => id !== me.user.id);
  return (others.length > 0 ? others : [me.user.id]).flatMap((id) => users.find((user) => user.id === id) ?? []);
}

/** The name of a channel, without its `#`; of a direct message the people in it: "Priya Nair, Jonas Weber". */
export const nameOf = (channel: Channel, boot: Boot) =>
  channel.kind === "dm" ? othersIn(channel, boot).map(({ name }) => name).join(", ") || "Somebody" : (channel.name ?? "");

/** The same as one writes it: "#general", "Tom Becker". */
export const titleOf = (channel: Channel, boot: Boot) => (channel.kind === "dm" ? "" : "#") + nameOf(channel, boot);

const presenceOf = ({ active_user_ids }: Boot, id: number) => (active_user_ids.includes(id) ? "active" as const : "away" as const);

/** The dot beside somebody. A bot has none, and nobody has who is deactivated. */
export const dotOf = ({ id, kind, deactivated_at }: User, boot: Boot) => (kind === "bot" || deactivated_at !== null ? undefined : presenceOf(boot, id));

/** Whether a person is here now. */
export const usePresence = (userId: number) => presenceOf(useBoot(), userId);

/** Who can be picked in a combobox: people and bots, by name. */
export const choices = (users: User[]): Choice[] =>
  users.filter(({ deactivated_at }) => deactivated_at === null).sort((a, b) => a.name.localeCompare(b.name)).map((user) => ({ id: user.id, name: user.name, note: `@${user.handle}`, user }));
