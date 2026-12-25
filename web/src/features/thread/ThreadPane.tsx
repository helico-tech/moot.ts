import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useParams } from "react-router";
import { ApiError, words } from "@/api/client";
import type { Boot } from "@/api/events";
import { keepPending, loadNewer, loadOlder, type Message as Of, type Page, readPage, threadKey } from "@/api/messages";
import { useBoot } from "@/app/boot";
import { useLeave } from "@/app/Page";
import { RightPane } from "@/app/RightPane";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { Composer, EDIT_LAST, type EditLast } from "@/features/composer/Composer";
import { discard, sendAgain } from "@/features/composer/outbox";
import { type Channel, join, useChannel } from "@/features/conversation/channels";
import { DayLine } from "@/features/conversation/DayLine";
import { startEditing } from "@/features/conversation/editing";
import { joins, Message, type Sending } from "@/features/conversation/Message";
import { MessageList, type MessageListHandle, type Place, type Start } from "@/features/conversation/MessageList";
import { useWhere } from "@/features/conversation/where";
import { count, day, replies, sameDay } from "@/lib/format";
import { titleOf } from "@/lib/people";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";

const LIT = 1600; // ms
const AGAIN = 3000; // ms until a page that did not come is asked for once more

/** `/c/<channel>/t/<message>`: a message with everything that was answered to it. */
export function ThreadPane() {
  const boot = useBoot(), { channel: at, message } = useParams(), { channel } = useChannel(at), root = Number(message);
  if (!channel) return null; // `Conversation` has said so
  return (
    <RightPane title="Thread" of={titleOf(channel, boot)} to={`/c/${channel.id}`} linked>
      {Number.isSafeInteger(root) && root > 0 ? <Thread key={root} channel={channel} boot={boot} root={root} /> : <Gone to={`/c/${channel.id}`} />}
    </RightPane>
  );
}

/** Nothing hangs from this message any more, or it never was there. */
function Gone({ to }: { to: string }) {
  const leave = useEffectEvent(useLeave(to)), said = useRef(false);
  useEffect(() => {
    if (said.current) return;
    said.current = true;
    toast("That message is gone.");
    void leave();
  }, []);
  return null;
}

/** `?m=<id>`: the reply that the address is about. `key` is another one each time that somebody goes there. */
function useWanted() {
  const { search, key } = useLocation(), id = Number(new URLSearchParams(search).get("m"));
  return { id: Number.isSafeInteger(id) && id > 0 ? id : undefined, key };
}

/** Whether the list can show it. The first one waits for those before it (MessageList). */
const has = (page: Page, id: number) => page.items.findIndex((message) => message.id === id) >= (page.has_older ? 1 : 0);

/** The replies around one, or the newest ones when it is gone. The address may also be about the root itself, which is above them. */
async function read(channel: number, root: number, id: number | undefined, signal?: AbortSignal) {
  if (id !== undefined && id !== root) {
    const page = await readPage(channel, { around: id }, signal, root);
    if (has(page, id)) return page;
    toast("That message is gone.");
  }
  return readPage(channel, {}, signal, root);
}

type Props = { channel: Channel; boot: Boot; root: number };

function Thread({ channel, boot, root }: Props) {
  const qc = useQueryClient(), { id, me, archived_at } = channel, { id: wanted } = useWanted(), around = useRef(wanted), to = `/c/${id}`, { search } = useLocation();
  // Events keep what is cached up to date, but it can end in the middle, after a jump.
  useState(() => {
    const page = qc.getQueryData<Page>(threadKey(root));
    if (page && (wanted === undefined ? page.has_newer : !has(page, wanted))) qc.removeQueries({ queryKey: threadKey(root) });
  });
  const { data: page, error, refetch } = useQuery({
    queryKey: threadKey(root),
    queryFn: async ({ signal }) => keepPending(qc, threadKey(root), await read(id, root, around.current, signal)),
    staleTime: Infinity,
    refetchOnMount: !!me || "always", // of a channel that one only looks at no event tells
  });

  const top = page?.root;
  if (!page && error instanceof ApiError && error.status === 404) return <Gone to={to} />;
  if (top && top.id !== root) return <Navigate to={{ pathname: `${to}/t/${top.id}`, search: search || `?m=${root}` }} replace />; // the address of a reply
  if (top && top.deleted_at !== null && top.reply_count === 0) return <Gone to={to} />;
  return (
    <>
      <div className="relative min-h-0 flex-1">
        {page && top ? <Shown page={page} top={top} around={around} channel={channel} boot={boot} root={root} />
          : error ? (
            <EmptyState
              icon="warning"
              title="Can’t load this thread"
              text="Check your connection and try again."
              action={<Button onClick={(event) => { event.currentTarget.closest("aside")?.focus(); void refetch(); }}>Try again</Button>}
            />
          ) : <Waiting />}
      </div>
      {archived_at === null && (me ? <Composer key={root} channel={channel} boot={boot} thread={root} /> : (
        <div className="mx-(--gutter) mb-4 flex min-h-13 items-center justify-between gap-4 rounded-lg border bg-card py-2 pr-2 pl-4 text-sm">
          <p className="min-w-0 text-balance wrap-anywhere">{`You’re looking at #${channel.name}.`}</p>
          <Button variant="primary" onClick={(event) => { event.currentTarget.closest("aside")?.focus(); void join(qc, channel); }}>Join channel</Button>
        </div>
      ))}
    </>
  );
}

/** One page at a time. */
function useLoad(load: () => Promise<void>) {
  const busy = useRef(false), [round, setRound] = useState(0);
  return useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    const done = () => { busy.current = false; setRound((n) => n + 1); }; // another function: the list then asks whether it needs more
    load().then(done, () => setTimeout(done, AGAIN));
  }, [load, round]);
}

function Shown({ channel, boot, root, page, top, around }: Props & { page: Page; top: Of; around: RefObject<number | undefined> }) {
  const qc = useQueryClient(), wanted = useWanted(), today = useToday(), list = useRef<MessageListHandle>(null), { id } = channel, me = boot.me.user.id;
  const where = useWhere(channel, boot, root);
  const older = useLoad(useCallback(() => loadOlder(qc, id, root), [qc, id, root])), newer = useLoad(useCallback(() => loadNewer(qc, id, root), [qc, id, root]));

  // Another run of replies is another list, which opens at its own place.
  const [view, setView] = useState<{ round: number; start: Start }>(() => ({ round: 0, start: wanted.id !== undefined && has(page, wanted.id) ? { id: wanted.id } : "end" }));
  const [lit, setLit] = useState(wanted.id === root ? root : view.start === "end" ? undefined : view.start.id);
  useEffect(() => {
    if (lit === undefined) return;
    const timer = setTimeout(() => setLit(undefined), LIT);
    return () => clearTimeout(timer);
  }, [lit]);
  const show = async (message?: number) => {
    try {
      const next = await read(id, root, message), start = message !== undefined && has(next, message) ? { id: message } : "end";
      around.current = start === "end" ? undefined : message;
      qc.setQueryData<Page>(threadKey(root), keepPending(qc, threadKey(root), next));
      setView(({ round }) => ({ round: round + 1, start }));
      setLit(start === "end" ? undefined : start.id);
    } catch (error) {
      toast(words(error), { kind: "error" });
    }
  };
  const been = useRef(wanted.key);
  const go = useEffectEvent((message: number) => { if (message === root || list.current?.jumpTo(message)) setLit(message); else void show(message); });
  useEffect(() => {
    if (wanted.id === undefined || been.current === wanted.key) return;
    been.current = wanted.key;
    go(wanted.id);
  }, [wanted.id, wanted.key]);

  // What I am sending stands after the last one, and takes me there.
  const pending = page.pending, rows = useMemo(() => (page.has_newer || !pending?.length ? page.items : [...page.items, ...pending.map(({ message }) => message)]), [page.items, page.has_newer, pending]);
  const sending = useMemo(() => new Map(pending?.map(({ message, failed }): [number, Sending] => [message.id, { failed, again: () => sendAgain(qc, message), drop: () => discard(qc, message) }])), [pending, qc]);
  const going = pending?.findLast(({ failed }) => failed === null)?.message.nonce;
  const follow = useEffectEvent(() => { if (page.has_newer) void show(); else list.current?.toEnd(); });
  useEffect(() => { if (going) follow(); }, [going]);

  const onEditLast = useEffectEvent(({ detail }: CustomEvent<EditLast>) => {
    if (detail.channel !== id || detail.thread !== root) return;
    const message = page.items.findLast((one) => one.user_id === me && one.deleted_at === null);
    if (!message) return;
    list.current?.jumpTo(message.id);
    startEditing(message, root);
  });
  useEffect(() => {
    const edit = (event: Event) => onEditLast(event as CustomEvent<EditLast>);
    window.addEventListener(EDIT_LAST, edit);
    return () => window.removeEventListener(EDIT_LAST, edit);
  }, []);

  // What came in while the end was not on the screen.
  const newest = (page.beyond?.at(-1) ?? page.items.at(-1))?.id ?? 0;
  const [{ atEnd, far }, setPlace] = useState<Place>({ atEnd: view.start === "end", far: false }), [seen, setSeen] = useState(newest);
  useEffect(() => { if (atEnd && !page.has_newer) setSeen(newest); }, [atEnd, page.has_newer, newest]);
  const fresh = useMemo(() => [...page.items, ...(page.beyond ?? [])].filter((message) => message.id > seen && message.user_id !== me).length, [page.items, page.beyond, seen, me]);

  return (
    <>
      <MessageList
        key={view.round}
        ref={list}
        label="Replies"
        fromTop
        messages={rows}
        top={<><Message message={top} where={where} lit={lit === root} /><Divider replies={top.reply_count} /></>}
        start={view.start}
        hasOlder={page.has_older}
        loadOlder={older}
        hasNewer={page.has_newer}
        loadNewer={newer}
        onPlace={setPlace}
        row={(message: Of, before, stop) => (
          <>
            {!sameDay(message.created_at, (before ?? top).created_at) && <DayLine label={day(message.created_at, today)} />}
            <Message message={message} where={where} joined={joins(message, before)} stop={stop} lit={message.id === lit} sending={sending.get(message.id)} />
          </>
        )}
      />
      {(page.has_newer || far || (fresh > 0 && !atEnd)) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
          <Button
            icon="arrow-down"
            className="pointer-events-auto rounded-full shadow-sm"
            onClick={(event) => { event.currentTarget.closest("aside")?.focus(); if (page.has_newer) void show(); else list.current?.toEnd(); }}
          >
            {fresh > 0 ? `${count(fresh)} new ${fresh === 1 ? "message" : "messages"}` : "Jump to latest"}
          </Button>
        </div>
      )}
    </>
  );
}

function Divider({ replies: n }: { replies: number }) {
  const label = n === 0 ? "No replies yet" : replies(n);
  return (
    <div className="px-(--gutter) pt-3 pb-1">
      <div role="separator" aria-label={label} className="flex items-center gap-3 text-xs font-medium text-muted-foreground after:h-px after:flex-1 after:bg-border">{label}</div>
    </div>
  );
}

const Line = ({ widths }: { widths: string[] }) => (
  <div className="flex gap-3">
    <Skeleton shape="circle" className="mt-0.5 size-9 shrink-0" />
    <div className="max-w-170 flex-1">
      <div className="flex h-5 items-center max-sm:h-[22px]"><Skeleton className="w-24" /></div>
      {widths.map((width) => <div key={width} className="flex h-[22px] items-center max-sm:h-6"><Skeleton className={cn(width)} /></div>)}
    </div>
  </div>
);

/** One message, the divider and three replies. */
const Waiting = () => (
  <Loading className="flex flex-col gap-2.5 px-(--gutter) pt-2">
    <Line widths={["w-4/5", "w-2/5"]} />
    <div className="flex h-7 items-center gap-3"><Skeleton className="w-16" /><span className="h-px flex-1 bg-border" /></div>
    <Line widths={["w-3/5"]} />
    <Line widths={["w-3/4", "w-1/3"]} />
    <Line widths={["w-1/2"]} />
  </Loading>
);
