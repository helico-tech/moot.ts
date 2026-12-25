import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, type RefObject, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { call, words } from "@/api/client";
import { type Boot, putPlace, useConnection } from "@/api/events";
import { keepPending, listKey, loadNewer, loadOlder, lookAgain, type Message as Of, type Page, readPage } from "@/api/messages";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import type { IconName } from "@/components/ui/icon";
import { toast } from "@/components/ui/toast";
import { EDIT_LAST, type EditLast } from "@/features/composer/Composer";
import { discard, sendAgain } from "@/features/composer/outbox";
import { count, day, sameDay } from "@/lib/format";
import { titleOf } from "@/lib/people";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import type { Channel } from "./channels";
import { ConversationSkeleton } from "./ConversationSkeleton";
import { DayLine } from "./DayLine";
import { startEditing } from "./editing";
import { joins, Message, type Sending } from "./Message";
import { MessageList, type MessageListHandle, type Place, type Start } from "./MessageList";
import { useNews } from "./news";
import { useWhere } from "./where";

const LIT = 1600; // ms
const AGAIN = 3000; // ms until a page that did not come is asked for once more
const OFTEN = 1000; // ms between two times that it says what was read
const SETTLES = 250; // ms that the newest message has to be on the screen for that

/** Where the messages start that are read: around the one that somebody was sent to, or around what one has read last. Without one: the newest ones. */
type Around = { message: number } | { mark: number } | undefined;

/** Whether the list can show it. The first one waits for those before it (MessageList). */
const has = (page: Page, id: number) => page.items.findIndex((message) => message.id === id) >= (page.has_older ? 1 : 0);
/** Whether nothing new is missing before the first message of it. */
const covers = (page: Page, mark: number) => !page.has_older || (page.items[1]?.id ?? Infinity) <= mark;

/** The messages around one, or the newest ones when it is gone. */
async function read(channel: number, around: Around, signal?: AbortSignal) {
  if (around && "mark" in around) return readPage(channel, { around: around.mark }, signal);
  if (around) {
    const page = await readPage(channel, { around: around.message }, signal);
    if (has(page, around.message)) return page;
    toast("That message is gone.");
  }
  return readPage(channel, {}, signal);
}

/** `?m=<id>`: the message that the address is about. `key` is another one each time that somebody goes there. In the address of a thread it is a reply. */
function useWanted(pane: boolean) {
  const { search, key } = useLocation(), id = Number(new URLSearchParams(search).get("m"));
  return { id: !pane && Number.isSafeInteger(id) && id > 0 ? id : undefined, key };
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

/** Whether somebody looks at this window now. */
function useLooking() {
  const look = () => !document.hidden && document.hasFocus(), [looking, setLooking] = useState(look);
  useEffect(() => {
    const now = () => setLooking(look());
    window.addEventListener("focus", now);
    window.addEventListener("blur", now);
    document.addEventListener("visibilitychange", now);
    return () => {
      window.removeEventListener("focus", now);
      window.removeEventListener("blur", now);
      document.removeEventListener("visibilitychange", now);
    };
  }, []);
  return looking;
}

type Props = {
  channel: Channel;
  boot: Boot;
  /** What stands above the first message. */
  top: ReactNode;
  /** The thread that is open beside it. */
  thread: number | undefined;
  /** Whether a pane is open. */
  pane: boolean;
  /** The pane lies over it: nobody sees it now. */
  covered: boolean;
};

/** The messages of a channel, or why there are none. */
export function Messages(props: Props) {
  const { id, me } = props.channel, qc = useQueryClient(), { id: wanted } = useWanted(props.pane), live = !!me;
  // What was new when one came here. It stays so until one leaves.
  const [mark] = useState(() => (me && me.unread_count > 0 ? me.last_read_id : undefined));
  const around = useRef<Around>(wanted !== undefined ? { message: wanted } : mark !== undefined ? { mark } : undefined);
  // Events keep what is cached up to date, but it can end in the middle, after a jump, or begin after the first new message.
  useState(() => {
    const page = qc.getQueryData<Page>(listKey(id));
    if (page && (wanted !== undefined ? !has(page, wanted) : page.has_newer || (mark !== undefined && !covers(page, mark)))) qc.removeQueries({ queryKey: listKey(id) });
  });
  const { data: page, isError, refetch } = useQuery({
    queryKey: listKey(id),
    queryFn: async ({ signal }) => keepPending(qc, listKey(id), await read(id, around.current, signal)),
    staleTime: Infinity,
    refetchOnMount: live || "always",
  });

  // Of a channel that one only looks at no event tells.
  useEffect(() => {
    if (live) return;
    const back = () => { if (!document.hidden) lookAgain(qc, id); };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [live, qc, id]);

  return (
    <div className="relative min-h-0 flex-1">
      {page ? <Shown page={page} around={around} opened={mark} {...props} />
        : <div className="h-full overflow-y-auto">{isError ? <CantLoad as="h2" again={() => void refetch()} /> : <ConversationSkeleton />}</div>}
    </div>
  );
}

type ShownProps = Props & { page: Page; around: RefObject<Around>; opened: number | undefined };

function Shown({ channel, boot, top, thread, pane, covered, page, around, opened }: ShownProps) {
  const { id, last_message_id, me } = channel, mine = boot.me.user.id, title = titleOf(channel, boot);
  const qc = useQueryClient(), wanted = useWanted(pane), today = useToday(), list = useRef<MessageListHandle>(null), where = useWhere(channel, boot);
  const older = useLoad(useCallback(() => loadOlder(qc, id), [qc, id])), newer = useLoad(useCallback(() => loadNewer(qc, id), [qc, id]));
  const news = useNews(id, me, thread);

  // The first new one. The line above it stays where it is, also when it is read by now.
  const [mark, setMark] = useState(opened);
  const first = useMemo(() => (mark === undefined ? undefined : page.items.find((message) => message.id > mark && message.user_id !== mine)?.id), [page.items, mark, mine]);

  // Another run of messages is another list, which opens at its own place.
  const [view, setView] = useState<{ round: number; start: Start }>(() => ({
    round: 0,
    start: wanted.id !== undefined && has(page, wanted.id) ? { id: wanted.id } : first !== undefined && has(page, first) ? { id: first, quarter: true } : "end",
  }));
  useEffect(() => { if (around.current && "mark" in around.current) around.current = undefined; }, [around]); // one has read on since, when it is read again
  const [lit, setLit] = useState(view.start === "end" || view.start.quarter ? undefined : view.start.id);
  useEffect(() => {
    if (lit === undefined) return;
    const timer = setTimeout(() => setLit(undefined), LIT);
    return () => clearTimeout(timer);
  }, [lit]);
  const show = async (message?: number) => {
    try {
      const next = await read(id, message === undefined ? undefined : { message }), start = message !== undefined && has(next, message) ? { id: message } : "end";
      around.current = start === "end" ? undefined : { message: start.id };
      qc.setQueryData<Page>(listKey(id), keepPending(qc, listKey(id), next));
      setView(({ round }) => ({ round: round + 1, start }));
      setLit(start === "end" ? undefined : start.id);
    } catch (error) {
      toast(words(error), { kind: "error" });
    }
  };
  const toEnd = () => { if (page.has_newer) void show(); else list.current?.toEnd(); };

  // Not again on the way back from a pane, which has an address of its own.
  const been = useRef(wanted.key);
  const go = useEffectEvent((message: number) => { if (list.current?.jumpTo(message)) setLit(message); else void show(message); });
  useEffect(() => {
    if (wanted.id === undefined || been.current === wanted.key) return;
    been.current = wanted.key;
    go(wanted.id);
  }, [wanted.id, wanted.key]);

  // What I am sending stands below all others, and whoever sends goes there.
  const pending = page.has_newer ? undefined : page.pending;
  const messages = useMemo(() => (pending?.length ? [...page.items, ...pending.map(({ message }) => message)] : page.items), [page.items, pending]);
  const sending = useMemo(() => new Map(pending?.map(({ message, failed }): [number, Sending] => [message.id, { failed, again: () => sendAgain(qc, message), drop: () => discard(qc, message) }])), [pending, qc]);
  const going = page.pending?.findLast(({ failed }) => failed === null)?.message.nonce, follow = useEffectEvent(toEnd);
  useEffect(() => { if (going) follow(); }, [going]);

  // What came in while the end was not on the screen.
  const newest = (page.beyond?.at(-1) ?? page.items.at(-1))?.id ?? 0;
  const [{ atEnd, far }, setPlace] = useState<Place>({ atEnd: view.start === "end", far: false }), [seen, setSeen] = useState(() => Math.max(newest, last_message_id ?? 0));
  useEffect(() => { if (atEnd && !page.has_newer) setSeen(newest); }, [atEnd, page.has_newer, newest]);
  const fresh = useMemo(() => [...page.items, ...(page.beyond ?? [])].filter((message) => message.id > seen && message.user_id !== mine).length, [page, seen, mine]);

  // It is read once the newest message is on the screen of a window that somebody looks at.
  const looking = useLooking(), live = useConnection() === "live", said = useRef(0), last = last_message_id ?? 0;
  const unread = !!me && (me.unread_count > 0 || me.mention_count > 0);
  const markRead = useEffectEvent(() => {
    if (!me) return;
    said.current = Date.now();
    putPlace(qc, { ...me, last_read_id: Math.max(last, me.last_read_id), unread_count: 0, mention_count: 0, unread_thread_ids: [], counted_to: Math.max(last, me.counted_to) });
    call("channel.mark_read", { channel: id, message_id: last }).then((place) => putPlace(qc, place), () => {}); // the next message says it again
  });
  const reads = unread && live && looking && atEnd && !covered && !page.has_newer;
  useEffect(() => {
    if (!reads) return;
    const timer = setTimeout(markRead, Math.max(SETTLES, said.current + OFTEN - Date.now()));
    return () => clearTimeout(timer);
  }, [reads, last]);

  // What comes while nobody looks is new when they are back.
  const away = useRef<number>(undefined), calm = useRef(true);
  useEffect(() => { calm.current = !unread; }, [unread]);
  useEffect(() => { away.current = !looking && calm.current ? newest : undefined; }, [looking]);
  useEffect(() => {
    if (away.current === undefined || !page.items.some((message) => message.id > away.current! && message.user_id !== mine)) return;
    setMark(away.current);
    away.current = undefined;
  }, [page.items, mine]);

  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || pane) return;
    if (unread && live) markRead();
    toEnd();
  });
  const onEditLast = useEffectEvent(({ detail }: CustomEvent<EditLast>) => {
    if (detail.channel !== id || detail.thread !== null) return;
    const message = page.items.findLast((one) => one.user_id === mine && one.deleted_at === null);
    if (!message) return;
    if (!atEnd) list.current?.jumpTo(message.id);
    startEditing(message);
  });
  useEffect(() => {
    const key = (event: KeyboardEvent) => onEscape(event), edit = (event: Event) => onEditLast(event as CustomEvent<EditLast>);
    window.addEventListener("keydown", key);
    window.addEventListener(EDIT_LAST, edit);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener(EDIT_LAST, edit); };
  }, []);

  const navigate = useNavigate(), to = `/c/${id}`;
  return (
    <>
      <MessageList
        key={view.round}
        ref={list}
        label={`Messages in ${title}`}
        messages={messages}
        top={top}
        start={view.start}
        hasOlder={page.has_older}
        loadOlder={older}
        hasNewer={page.has_newer}
        loadNewer={newer}
        onPlace={setPlace}
        row={(message: Of, before, stop) => {
          const starts = !before || !sameDay(message.created_at, before.created_at), isFirst = message.id === first;
          return (
            <>
              {(starts || isFirst) && <DayLine label={starts ? day(message.created_at, today) : undefined} fresh={isFirst} />}
              <Message
                message={message}
                where={where}
                joined={!starts && !isFirst && joins(message, before)}
                stop={stop}
                lit={message.id === lit}
                news={news.includes(message.id)}
                sending={sending.get(message.id)}
              />
            </>
          );
        }}
      />
      {news.length > 0 && (
        <Pill icon="comment" className="top-3" onClick={() => void navigate(`${to}/t/${news[0]}`, { state: { from: to } })}>
          {news.length === 1 ? "New replies in a thread" : `New replies in ${news.length} threads`}
        </Pill>
      )}
      {(page.has_newer || far || (fresh > 0 && !atEnd)) && (
        <Pill icon="arrow-down" className="bottom-4" onClick={toEnd}>{fresh > 0 ? `${count(fresh)} new ${fresh === 1 ? "message" : "messages"}` : "Jump to latest"}</Pill>
      )}
      <Said page={page} mine={mine} nameOf={(user) => where.users.get(user)?.name ?? "Somebody"} />
    </>
  );
}

/** Lies over the list, and takes one to what is not on the screen. */
const Pill = ({ icon, className, onClick, children }: { icon: IconName; className: string; onClick: () => void; children: string }) => (
  <div className={cn("pointer-events-none absolute inset-x-0 z-10 flex justify-center", className)}>
    <Button icon={icon} className="pointer-events-auto rounded-full shadow-sm" onClick={(event) => { event.currentTarget.closest("main")?.focus(); onClick(); }}>{children}</Button>
  </div>
);

const LINGERS = 1000; // ms: what comes together is said together

/** Tells a screen reader what others write while the conversation is open. */
function Said({ page, mine, nameOf }: { page: Page; mine: number; nameOf: (user: number) => string }) {
  const newest = (page.beyond?.at(-1) ?? page.items.at(-1))?.id ?? 0, heard = useRef(newest), [text, setText] = useState("");
  const say = useEffectEvent(() => {
    const more = [...page.items, ...(page.beyond ?? [])].filter((message) => message.id > heard.current && message.user_id !== mine);
    heard.current = newest;
    if (more.length > 0) setText(more.length > 2 ? `${count(more.length)} new messages` : more.map((message) => `${nameOf(message.user_id)}: ${message.text.slice(0, 200)}`).join("\n"));
  });
  useEffect(() => {
    if (newest <= heard.current) return;
    const timer = setTimeout(say, LINGERS);
    return () => clearTimeout(timer);
  }, [newest]);
  return <div aria-live="polite" className="sr-only">{text}</div>;
}

/** In place of the messages. `h1` where the page has no other title. */
export const CantLoad = ({ as, again }: { as: "h1" | "h2"; again: () => void }) => (
  <EmptyState
    as={as}
    icon="warning"
    title="Can’t load these messages"
    text="Check your connection and try again."
    action={<Button onClick={(event) => { event.currentTarget.closest("main")?.focus(); again(); }}>Try again</Button>}
  />
);
