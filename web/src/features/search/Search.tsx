import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { type KeyboardEvent, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigationType, useSearchParams } from "react-router";
import { call, type Schema, words } from "@/api/client";
import { useBoot } from "@/app/boot";
import { HOME, Page } from "@/app/Page";
import { Avatar } from "@/components/ui/avatar";
import { Button, type ButtonProps } from "@/components/ui/button";
import { type Command, CommandInput, CommandList } from "@/components/ui/command-list";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { SearchInput } from "@/components/ui/input";
import { Menu, MenuRadio } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import { type Channel, channelIcon, useChannels } from "@/features/conversation/channels";
import { useFinder } from "@/lib/find";
import { moment, when } from "@/lib/format";
import { nameOf, othersIn } from "@/lib/people";
import { bits, enough, partsOf } from "./hits";

const WAIT = 250; // ms after the last letter
const DAY = 86_400_000;
const TIMES = [{ value: "", label: "Any time" }, { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "365", label: "Last year" }];

/** Where the results were scrolled to, for whoever comes back to them. */
const places = new Map<string, number>();

/** `/search?q=&in=&from=&since=`: messages by their words. All of it is in the address, so the browser's Back leads to the same results. */
export function Search() {
  const [params, setParams] = useSearchParams(), { key, state } = useLocation(), boot = useBoot(), { channels } = useChannels();
  const query = params.get("q") ?? "", inside = Number(params.get("in")) || undefined, by = Number(params.get("from")) || undefined;
  const since = TIMES.some(({ value }) => value === params.get("since")) ? (params.get("since") ?? "") : "";
  const channel = channels.find(({ id }) => id === inside), author = boot.users.find(({ id }) => id === by);
  const narrowed = inside !== undefined || by !== undefined || since !== "";

  // The entry in the history stays one: Back leads out of the search, not through its letters.
  const set = (next: Record<string, string>) => setParams((before) => {
    for (const [name, value] of Object.entries(next)) if (value) before.set(name, value); else before.delete(name);
    return before;
  }, { replace: true, state });

  const [text, setText] = useState(query), sent = useRef(query);
  // Somebody else changed the address: the palette, or Back.
  useEffect(() => { if (query !== sent.current) { sent.current = query; setText(query); } }, [query]);
  const send = useEffectEvent((next: string) => { if (next === query) return; sent.current = next; set({ q: next }); });
  useEffect(() => {
    const timer = setTimeout(() => send(text.trim()), WAIT);
    return () => clearTimeout(timer);
  }, [text]);

  const looks = enough(query) && partsOf(query).length > 0;
  const { data, error, isPlaceholderData, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ["search.messages", query, inside, by, since],
    queryFn: ({ pageParam, signal }) => call("search.messages", {
      query,
      ...(inside !== undefined && { channel: inside }), ...(by !== undefined && { author: by }), ...(since && { from: Date.now() - Number(since) * DAY }), ...(pageParam && { cursor: pageParam }),
    }, signal),
    initialPageParam: "",
    getNextPageParam: ({ next_cursor }) => next_cursor ?? undefined,
    enabled: looks,
    placeholderData: keepPreviousData, // the list does not blink with each letter
    staleTime: 60_000, // who comes back from a result finds the same ones
  });
  const found = looks ? (data?.pages.flatMap(({ items }) => items) ?? []) : [], waits = looks && (!data || (isPlaceholderData && found.length === 0));

  // The next page before one is at the end of this one.
  const scroller = useRef<HTMLDivElement>(null), end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!end.current || !hasNextPage || isFetchingNextPage || error) return;
    const watch = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) void fetchNextPage(); }, { root: scroller.current, rootMargin: "400px" });
    watch.observe(end.current);
    return () => watch.disconnect();
  }, [hasNextPage, isFetchingNextPage, error, fetchNextPage, found.length]);

  const back = useNavigationType() === "POP", at = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (at.current === undefined && back && scroller.current) scroller.current.scrollTop = places.get(key) ?? 0;
    at.current = key;
  }, [key, back]);

  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!back) field.current?.focus(); }, [back]);

  /** Up, Down and Enter go through the results, from the field too. */
  const move = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    const rows = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-slot=result]") ?? [])], now = rows.findIndex((row) => row === document.activeElement);
    const typing = event.target === field.current;
    if (event.key === "Enter" && typing) {
      if (text.trim() !== query) send(text.trim()); // it does not wait for the letters
      else rows[0]?.click();
    } else if (event.key === "ArrowDown" && (typing || now >= 0)) rows[now + 1]?.focus();
    else if (event.key === "ArrowUp" && now >= 0) (rows[now - 1] ?? field.current)?.focus();
    else return;
    event.preventDefault();
  };

  return (
    <Page title="Search" back={HOME} fill>
      <div onKeyDown={move} className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 border-b px-8 py-4 max-sm:px-(--gutter) max-sm:py-3">
          <div className="max-w-180">
            <SearchInput ref={field} id="search" aria-label="Search messages" placeholder="Search messages" value={text} onValueChange={setText} />
            <div role="group" aria-label="Narrow it down" className="mt-2 flex flex-wrap gap-2">
              <Pick
                label="In" none="Any channel" chosen={inside === undefined ? undefined : channel ? nameOf(channel, boot) : "Somewhere"} find="Find a channel"
                options={channels.filter(({ kind, me }) => kind !== "dm" || me).map((one): Command => {
                  const [first] = othersIn(one, boot);
                  return { id: String(one.id), label: nameOf(one, boot), ...(one.kind === "dm" ? { user: first } : { icon: channelIcon(one) }) };
                }).sort((a, b) => Number(!!a.user) - Number(!!b.user) || a.label.localeCompare(b.label))}
                onPick={(id) => set({ in: id })}
              />
              <Pick
                label="From" none="Anyone" chosen={by === undefined ? undefined : (author?.name ?? "Somebody")} find="Find someone"
                options={[...boot.users].sort((a, b) => a.name.localeCompare(b.name)).map((user) => ({ id: String(user.id), label: user.name, note: `@${user.handle}`, user }))}
                onPick={(id) => set({ from: id })}
              />
              <Menu trigger={<Filter label="When" value={TIMES.find(({ value }) => value === since)!.label} on={since !== ""} />}>
                <MenuRadio label="When" options={TIMES} value={since} onValueChange={(next) => set({ since: next })} />
              </Menu>
            </div>
          </div>
        </div>
        <div ref={scroller} onScroll={({ currentTarget }) => places.set(key, currentTarget.scrollTop)} className="min-h-0 flex-1 overflow-y-auto px-8 py-4 max-sm:px-(--gutter)">
          <div className="max-w-180">
            {!enough(query) ? (
              <EmptyState inline icon="search" title="Search messages" text="Words in any channel you can read. Results are newest first." />
            ) : looks && error && !data ? (
              <EmptyState inline icon="warning" title={words(error)} action={<Button onClick={() => { field.current?.focus(); void refetch(); }}>Try again</Button>} />
            ) : waits ? <Waiting /> : found.length === 0 ? (
              <EmptyState
                inline
                icon="search"
                title={`Nothing found for “${query}”`}
                text="Try fewer or other words."
                action={narrowed && <Button onClick={() => { field.current?.focus(); set({ in: "", from: "", since: "" }); }}>Search everywhere</Button>}
              />
            ) : (
              <>
                <ul aria-label="Messages found" className="-mx-2">
                  {found.map((message) => <Result key={message.id} message={message} query={query} channel={channels.find(({ id }) => id === message.channel_id)} />)}
                </ul>
                <div ref={end} />
                {isFetchingNextPage && <Waiting rows={2} />}
                {error && !isFetchingNextPage && <div className="flex justify-center py-4"><Button onClick={() => void fetchNextPage()}>Try again</Button></div>}
              </>
            )}
          </div>
        </div>
        <p role="status" className="sr-only">{looks && data && !isPlaceholderData ? (found.length === 0 ? "Nothing found" : `${found.length}${hasNextPage ? " or more" : ""} found`) : ""}</p>
      </div>
    </Page>
  );
}

const Waiting = ({ rows = 4 }: { rows?: number }) => (
  <Loading>
    {["w-3/4", "w-1/2", "w-2/3", "w-3/5"].slice(0, rows).map((width) => (
      <span key={width} className="grid gap-3 py-4">
        <Skeleton className="w-20" />
        <span className="flex items-center gap-2"><Skeleton shape="circle" className="size-5" /><Skeleton className="w-32" /></span>
        <Skeleton className={width} />
      </span>
    ))}
  </Loading>
);

function Result({ message, query, channel }: { message: Schema<"Message">; query: string; channel: Channel | undefined }) {
  const boot = useBoot(), { pathname, search } = useLocation(), { id, channel_id, thread_id, user_id, created_at, text } = message;
  const author = boot.users.find((user) => user.id === user_id) ?? { id: user_id, name: "Somebody" };
  const to = thread_id === null ? `/c/${channel_id}?m=${id}` : `/c/${channel_id}/t/${thread_id}?m=${id}`;
  return (
    <li className="relative before:absolute before:inset-x-2 before:top-0 before:border-t before:border-border first:before:hidden">
      <Link
        to={to}
        state={{ from: pathname + search }}
        data-slot="result"
        className="block scroll-my-2 rounded-md px-2 py-3 transition-colors hover:bg-accent focus-visible:outline-offset-0 active:bg-pressed"
      >
        {channel && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            {channel.kind !== "dm" && <Icon name={channelIcon(channel)} />}
            <span className="truncate">{nameOf(channel, boot)}</span>
            {channel.archived_at !== null && <Tag>Archived</Tag>}
          </span>
        )}
        <span className="mt-1.5 flex items-center gap-2">
          <Avatar user={author} size={20} />
          <span title={author.name} className="truncate font-semibold">{author.name}</span>
          <span title={moment(created_at)} className="shrink-0 text-xs text-faint tabular-nums">{when(created_at)}{thread_id !== null && " · in a thread"}</span>
        </span>
        <span dir="auto" className="mt-1 line-clamp-3 text-base wrap-anywhere">
          {bits(text, query).map(({ text, hit }, i) => (hit ? <mark key={i} className="rounded-sm bg-mark text-foreground">{text}</mark> : text))}
        </span>
      </Link>
    </li>
  );
}

/** What a filter shows: "From: Tom Becker". */
const Filter = ({ label, value, on, ...props }: ButtonProps & { label: string; value: string; on: boolean }) => (
  <Button size="sm" className={on ? "max-w-60 min-w-0 shrink border-brand bg-brand-soft" : "max-w-60 min-w-0 shrink"} {...props}>
    <span className="truncate">{label}: {on ? value : value[0]!.toLowerCase() + value.slice(1)}</span>
    <Icon name="chevron-down" className="text-muted-foreground" />
  </Button>
);

type PickProps = { label: string; none: string; chosen: string | undefined; find: string; options: Command[]; onPick: (id: string) => void };

/** One channel or one person, found by typing. The first row is nobody in particular. */
function Pick({ label, none, chosen, find, options, onPick }: PickProps) {
  const [open, setOpen] = useState(false), [typed, setTyped] = useState(""), { contains } = useFinder(), wanted = typed.trim().replace(/^#/, "");
  const found = options.filter(({ label, note = "" }) => contains(label, wanted) || contains(note, wanted));
  const items = wanted ? found : [{ id: "", label: none }, ...found];
  return (
    <Popover
      label={label}
      align="start"
      className="w-80 p-2"
      open={open}
      onOpenChange={(opens) => { setOpen(opens); setTyped(""); }}
      trigger={<Filter label={label} value={chosen ?? none} on={chosen !== undefined} />}
    >
      {/* Its keys are its own: those of the results are behind it. */}
      <div onKeyDown={(event) => { if (event.key !== "Escape") event.stopPropagation(); }} className="flex max-h-80 flex-col gap-1">
        <CommandList label={label} groups={items.length > 0 ? [{ items }] : []} value={typed} match={wanted} onValueChange={setTyped} onPick={({ id }) => { setOpen(false); onPick(id); }}>
          <div className="shrink-0"><CommandInput label={find} placeholder={find} /></div>
        </CommandList>
        {items.length === 0 && <p className="px-2 py-1.5 text-muted-foreground">{label === "In" ? `No channel matches “${wanted}”` : `Nobody matches “${wanted}”`}</p>}
      </div>
    </Popover>
  );
}
