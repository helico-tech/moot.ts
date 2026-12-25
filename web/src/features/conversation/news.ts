import { useEffect, useMemo } from "react";
import type { Membership } from "#api/types";
import { store } from "@/lib/store";

/** The threads with answers for me that I have not seen, each with its channel. Reading the channel takes them out of the server's list, seen or not; here they stay until I open them, or load the page anew. */
const news = store<ReadonlyMap<number, number>>(new Map());

/** Those of one channel, the oldest first. The one that is open is seen. */
export function useNews(channel: number, me: Membership | null | undefined, open: number | undefined) {
  const told = me?.unread_thread_ids;
  useEffect(() => {
    const now = news.get(), more = told?.filter((id) => id !== open && now.get(id) !== channel) ?? [], seen = open !== undefined && now.has(open);
    if (more.length === 0 && !seen) return;
    news.set(new Map([...now, ...more.map((id) => [id, channel] as const)].filter(([id]) => id !== open)));
  }, [told, open, channel]);
  const all = news.use((now) => now);
  return useMemo(() => [...all].filter(([, of]) => of === channel).map(([id]) => id).sort((a, b) => a - b), [all, channel]);
}
