import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { call, type Schema } from "@/api/client";
import { type Boot, MEMBERS } from "@/api/events";
import type { Completion } from "@/components/ui/completions";
import { byName, channelIcon, useChannels } from "@/features/conversation/channels";
import { loadEmoji, recentEmoji, searchEmoji } from "@/lib/emoji";
import { useFinder } from "@/lib/find";
import type { Asked } from "./text";

type Channel = Schema<"Channel">;
type User = Schema<"User">;
/** `text`: what takes the place of what was typed. */
export type Suggestion = Completion & { text: string };

const MANY = 50;

type Finder = { startsWith: (text: string, word: string) => boolean; contains: (text: string, word: string) => boolean };

/** Best first: a handle or a word of the name that starts with it. Nothing when it is nowhere in there. */
function fit({ startsWith, contains }: Finder, word: string, ...names: string[]) {
  if (names.some((name) => name.split(/\s+/).some((part) => startsWith(part, word)))) return 0;
  return names.some((name) => contains(name, word)) ? 1 : 2;
}

/** The people of the channel first, then the others, and `@channel` last. `inside`: nobody knows yet, or the others have no place here. */
export function suggestPeople(users: User[], inside: ReadonlySet<number> | undefined, me: number, word: string, everyone: string | undefined, find: Finder): Suggestion[] {
  const people = users.filter(({ id, deactivated_at }) => id !== me && deactivated_at === null)
    .map((user) => ({ user, fits: fit(find, word, user.handle, user.name), out: inside !== undefined && !inside.has(user.id) }))
    .filter(({ fits }) => fits < 2)
    .sort((a, b) => Number(a.out) - Number(b.out) || a.fits - b.fits || a.user.name.localeCompare(b.user.name))
    .slice(0, MANY)
    .map(({ user, out }): Suggestion => ({ id: String(user.id), label: user.name, note: out ? "not in this channel" : `@${user.handle}`, user, text: `@${user.handle} ` }));
  if (everyone === undefined || !"channel".startsWith(word.toLowerCase())) return people;
  return [...people, { id: "channel", label: "@channel", note: `Everyone in ${everyone}`, icon: "users", text: "@channel " }];
}

export function suggestChannels(channels: Channel[], word: string, find: Finder): Suggestion[] {
  return channels.filter(({ kind, archived_at }) => kind !== "dm" && archived_at === null)
    .map((channel) => ({ channel, fits: fit(find, word, ...(channel.name ?? "").split(/[-_]/), channel.name ?? "") }))
    .filter(({ fits }) => fits < 2)
    .sort((a, b) => a.fits - b.fits || byName(a.channel, b.channel))
    .slice(0, MANY)
    .map(({ channel }) => ({ id: String(channel.id), label: channel.name ?? "", icon: channelIcon(channel), text: `#${channel.name} ` }));
}

const NAMES = { "@": "People", "#": "Channels", ":": "Emoji" };

/** What the word that is being typed can become. */
export function useSuggestions(asked: Asked | undefined, channel: Channel, boot: Boot): { label: string; rows: Suggestion[] } {
  const find = useFinder(), { kind, word = "" } = asked ?? {}, dm = channel.kind === "dm";
  const members = useQuery({ queryKey: [...MEMBERS, channel.id], queryFn: ({ signal }) => call("channel.members", { channel: channel.id, limit: 1000 }, signal), enabled: kind === "@" && !dm });
  const { channels } = useChannels(kind === "#");
  const { data: emoji } = useQuery({ queryKey: ["emoji"], queryFn: loadEmoji, enabled: kind === ":", staleTime: Infinity });
  const rows = useMemo((): Suggestion[] => {
    if (kind === "@") {
      if (dm) return suggestPeople(boot.users.filter(({ id }) => channel.member_ids?.includes(id)), undefined, boot.me.user.id, word, undefined, find);
      if (members.isPending) return []; // who is in it comes first, so it is not shown before that is known
      return suggestPeople(boot.users, members.data && new Set(members.data.items.map(({ user_id }) => user_id)), boot.me.user.id, word, `#${channel.name}`, find);
    }
    if (kind === "#") return suggestChannels(channels, word, find);
    if (kind !== ":" || !emoji) return [];
    return searchEmoji(emoji, word, recentEmoji()).slice(0, MANY).map(({ emoji, names }) => {
      const name = names.find((one) => one.includes(word.toLowerCase())) ?? names[0]!;
      return { id: emoji, label: name, emoji, text: emoji };
    });
  }, [kind, word, dm, boot.users, boot.me.user.id, channel.member_ids, channel.name, members.isPending, members.data, channels, emoji, find]);
  return { label: kind ? NAMES[kind] : "", rows };
}
