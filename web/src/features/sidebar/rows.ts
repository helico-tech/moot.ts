import type { Boot } from "@/api/events";
import { type Channel, listed } from "@/features/conversation/channels";

/** So many direct messages show at once. The others are behind "Show more". */
const FEW = 15;

/** Your level here: that of the channel, or else your own. */
export const levelOf = ({ me }: Channel, boot: Boot) => me?.notify ?? boot.me.notify;

/** How a conversation shows in a list (ui.md, 5.2). One on "Nothing" is quiet: neither bold nor a pill. */
export function look(channel: Channel, boot: Boot): { state: "read" | "unread" | "quiet"; count: number } {
  if (levelOf(channel, boot) === "none") return { state: "quiet", count: 0 };
  const { unread_count = 0, mention_count = 0 } = channel.me ?? {};
  return { state: unread_count > 0 || mention_count > 0 ? "unread" : "read", count: mention_count };
}

export const isNew = (channel: Channel, boot: Boot) => look(channel, boot).state === "unread";

const at = ({ last_message_at, created_at }: Channel) => last_message_at ?? created_at;

/** Your direct messages, the newest first. One without a message is there for who opened it alone. */
export const directs = (boot: Boot, open?: number) =>
  boot.channels
    .filter(({ id, kind, me, last_message_id, created_by }) => kind === "dm" && me && (last_message_id !== null || created_by === boot.me.user.id || id === open))
    .sort((a, b) => at(b) - at(a) || b.id - a.id);

/** The ones that show before "Show more": the first few, and what is new or open. */
export const folded = (all: Channel[], boot: Boot, open?: number) => all.filter((channel, i) => i < FEW || channel.id === open || isNew(channel, boot));

/** Everything in the sidebar, from top to bottom. */
export const conversations = (boot: Boot, open?: number) => [...listed(boot), ...directs(boot, open)];

/** The one above or below the open one; with none open the last or the first. `unread`: the next one with something new. */
export function neighbour(boot: Boot, open: number | undefined, step: 1 | -1, unread: boolean) {
  const all = conversations(boot, open), from = all.findIndex(({ id }) => id === open);
  for (let i = from < 0 && step < 0 ? all.length - 1 : from + step; i >= 0 && i < all.length; i += step) {
    if (!unread || isNew(all[i]!, boot)) return all[i];
  }
}

/** All the pills together, but for those of the open conversation when it is given. */
export const pills = (boot: Boot, but?: number) =>
  conversations(boot).reduce((sum, channel) => (channel.id === but ? sum : sum + look(channel, boot).count), 0);
