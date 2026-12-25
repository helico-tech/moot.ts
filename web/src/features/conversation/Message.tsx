import { type KeyboardEvent, memo, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { Message as Of } from "@/api/messages";
import { Avatar, AvatarGroup } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { FileViews } from "@/features/files/FileViews";
import { moment, replies, sameDay, shortTime, time, when } from "@/lib/format";
import { Markdown } from "@/lib/markdown";
import { mentionsIn } from "@/lib/mentions";
import { usePhone } from "@/lib/phone";
import { InTab } from "@/lib/tab";
import { cn } from "@/lib/utils";
import { DeleteMessage, Pressed, Toolbar, type ToolbarHandle, useActions } from "./Actions";
import { EditBox } from "./EditBox";
import { boxIn, useEditing } from "./editing";
import { useLongPress } from "./press";
import { Reactions } from "./Reactions";
import { userOf, type Where } from "./where";

const JOINS = 5 * 60_000;

/** Whether it belongs to the one before it: the same author, soon after it, on the same day (ui.md, section 6). */
export const joins = (message: Of, before: Of | undefined) =>
  before !== undefined && before.user_id === message.user_id && before.deleted_at === null && message.deleted_at === null
  && message.created_at - before.created_at < JOINS && sameDay(message.created_at, before.created_at);

/** What became of one that I am sending. */
export type Sending = { failed: string | null; again: () => void; drop: () => void };

type Props = {
  message: Of;
  where: Where;
  /** It is one group with the one before it. */
  joined?: boolean;
  /** Tab stops here. */
  stop?: boolean;
  /** Somebody was sent to it. */
  lit?: boolean;
  /** There are answers in its thread for you that you have not seen. */
  news?: boolean;
  /** The server has not taken it yet. */
  sending?: Sending;
};

const TEXT = "min-w-0 flex-1";

/** One message, in the conversation or in the pane of its thread. */
export const Message = memo(function Message({ message, where, joined = false, stop = false, lit = false, news = false, sending }: Props) {
  const { id, user_id, text, created_at, edited_at, deleted_at, files, reactions } = message, gone = deleted_at !== null, real = !sending;
  const author = userOf(where, user_id), at = time(created_at), clock = { dateTime: new Date(created_at).toISOString(), title: moment(created_at) };
  const phone = usePhone(), navigate = useNavigate(), actions = useActions(message, where), tab = stop ? 0 : -1;
  const [near, setNear] = useState(false), [focused, setFocused] = useState(false), [pressed, setPressed] = useState(false), [asks, setAsks] = useState(false);
  const editing = useEditing(id, where.thread) && real && !gone, tools = useRef<ToolbarHandle>(null);
  const press = useLongPress(() => setPressed(true), phone && real && !gone && !editing);

  useEffect(() => { setFocused(false); setNear(false); }, [editing]); // the box or the menu goes from under the focus and the mouse, and nobody says so

  // While it is on its way the app reads for itself who is named. After that the server has said it.
  const mentions = useMemo(() => {
    if (real) return message.mentions;
    const named = mentionsIn(text);
    return [...where.users.values()].filter(({ handle }) => named.includes(handle)).map((user) => user.id);
  }, [real, message.mentions, text, where.users]);
  const forMe = real && mentions.includes(where.me);
  const edited = useMemo(() => edited_at !== null && <span title={moment(edited_at)} className="text-xs text-faint"> (edited)</span>, [edited_at]);

  const profile = (event: MouseEvent) => {
    event.stopPropagation();
    const to = `/c/${where.channel}`;
    void navigate(`${to}/u/${user_id}`, { state: { from: to, message: id } });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !real) return;
    const run = { e: actions.canEdit && actions.edit, r: actions.canReact && (() => tools.current?.react()), t: actions.canReply && actions.thread, delete: actions.canDelete && (() => setAsks(true)) }[event.key === "Backspace" ? "delete" : event.key.toLowerCase()];
    if (!run) return;
    event.preventDefault();
    run();
  };

  let body: ReactNode;
  if (gone) {
    body = (
      <>
        <span aria-hidden="true" className="mt-0.5 size-9 shrink-0 rounded-full bg-accent forced-colors:border" />
        <div className={cn(TEXT, "py-2 max-sm:py-1.5")}>
          <p className="text-base text-faint italic">This message was deleted.</p>
          <ThreadLine message={message} where={where} tab={tab} news={news} onOpen={actions.thread} />
        </div>
      </>
    );
  } else {
    const face = <Avatar user={author} />;
    body = (
      <>
        {joined ? (
          // The name of the message says it, so this is for the eye alone.
          <span aria-hidden="true" className="flex h-[22px] w-9 shrink-0 items-center justify-end max-sm:h-6">
            <time {...clock} className="text-xs text-faint tabular-nums opacity-0 group-hover/message:opacity-100 group-focus-visible/message:opacity-100">{shortTime(created_at)}</time>
          </span>
        ) : phone ? (
          // 44 px to press, in the place of a face of 36.
          <button type="button" tabIndex={tab} onClick={profile} className="-mx-1 -mt-0.5 -mb-1 size-11 shrink-0 rounded-full p-1">{face}<span className="sr-only">{author.name}’s profile</span></button>
        ) : <span onClick={profile} className="mt-0.5 size-9 shrink-0 cursor-pointer">{face}</span>}
        <div className={TEXT}>
          {!joined && (
            <div className="flex h-5 items-baseline gap-2 max-sm:h-[22px]">
              {phone ? <span data-slot="message-author" title={author.name} className="truncate text-base font-semibold">{author.name}</span> : (
                <button type="button" data-slot="message-author" title={author.name} aria-label={`${author.name}’s profile`} tabIndex={tab} onClick={profile} className="relative -mt-0.5 truncate pt-0.5 text-base font-semibold hover:underline">{author.name}</button>
              )}
              {author.kind === "bot" && <Tag className="self-center">Bot</Tag>}
              <time {...clock} className={cn("shrink-0 text-xs tabular-nums", lit ? "text-muted-foreground" : "text-faint")}>{at}</time>
            </div>
          )}
          {editing ? <EditBox message={message} onDelete={() => setAsks(true)} />
            : text !== "" && <Slow on={sending?.failed === null}><Markdown text={text} message={id} mentions={mentions} dm={where.kind === "dm"} after={edited || null} /></Slow>}
          {files.length > 0 && <FileViews message={message} where={where} tab={tab} spaced={text !== "" || !joined} />}
          {sending?.failed != null && <NotSent {...sending} />}
          {reactions.length > 0 && <Reactions message={message} where={where} tab={tab} />}
          <ThreadLine message={message} where={where} tab={tab} news={news} onOpen={actions.thread} />
        </div>
        {real && !phone && !editing && <Toolbar ref={tools} message={message} where={where} shown={near || focused} onDelete={() => setAsks(true)} />}
      </>
    );
  }
  return (
    <InTab value={tab}>
      <article
        data-slot="message"
        data-message={id}
        data-for-me={forMe || undefined}
        aria-label={gone ? `Deleted message, ${at}` : `${author.name}, ${at}`}
        tabIndex={tab}
        onKeyDown={onKeyDown}
        onPointerEnter={() => setNear(true)}
        onPointerLeave={() => setNear(false)}
        onFocus={({ target }) => setFocused(target.matches(":focus-visible"))}
        onBlur={({ currentTarget, relatedTarget }) => { if (!currentTarget.contains(relatedTarget)) setFocused(false); }}
        {...press}
        className={cn(
          "group/message relative flex gap-3 px-(--gutter) transition-colors -outline-offset-2 hover:bg-row-hover max-sm:select-none max-sm:[-webkit-touch-callout:none]",
          joined ? "py-0.5" : "pt-2 pb-0.5",
          forMe && "bg-brand-soft before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-brand hover:bg-brand-soft forced-colors:before:bg-[Highlight]",
          lit && "bg-selected hover:bg-selected",
        )}
      >
        {body}
      </article>
      {phone && real && !gone && <Pressed message={message} where={where} open={pressed} onClose={() => setPressed(false)} onDelete={() => setAsks(true)} />}
      {asks && <DeleteMessage message={message} open onClose={() => setAsks(false)} />}
    </InTab>
  );
});

/** Dims a text that takes longer than 400 ms to be sent. What is quicker shows nothing. */
function Slow({ on, children }: { on: boolean; children: ReactNode }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!on) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), 400);
    return () => clearTimeout(timer);
  }, [on]);
  return <div className={slow ? "text-muted-foreground" : undefined}>{children}</div>;
}

function NotSent({ failed, again, drop }: Sending) {
  // The button goes, and the focus would go with it.
  const press = (run: () => void) => ({ currentTarget }: MouseEvent) => { boxIn(currentTarget.closest("aside, main"))?.focus({ preventScroll: true }); run(); };
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-1 text-sm">
      <span className="mr-1 text-destructive">{failed === "Not sent." ? failed : `Not sent. ${failed}`}</span>
      <Button size="sm" variant="ghost" className="text-link" onClick={press(again)}>Try again</Button>
      <Button size="sm" variant="ghost" onClick={press(drop)}>Delete</Button>
    </div>
  );
}

/** Under a message with answers: who wrote them, how many, and when the last one came. */
function ThreadLine({ message, where, tab, news, onOpen }: { message: Of; where: Where; tab: 0 | -1; news: boolean; onOpen: () => void }) {
  const { reply_count, last_reply_at, reply_user_ids } = message;
  if (reply_count === 0 || where.thread !== null) return null;
  return (
    <button
      type="button"
      data-slot="message-thread"
      tabIndex={tab}
      onClick={onOpen}
      className="relative isolate mt-1 flex h-7 w-full max-w-170 items-center gap-2 rounded-md text-left text-xs before:absolute before:inset-y-0 before:right-0 before:-left-1 before:-z-10 before:rounded-md before:transition-colors hover:before:bg-accent max-sm:h-11"
    >
      <AvatarGroup users={reply_user_ids.map((id) => userOf(where, id))} />
      <span className={cn("shrink-0 text-sm text-link", news ? "font-semibold" : "font-medium")}>{replies(reply_count)}</span>
      {news && <span role="img" aria-label="New replies" className="size-2 shrink-0 rounded-full bg-brand" />}
      {last_reply_at !== null && <span className="truncate text-faint">Last reply at {when(last_reply_at)}</span>}
    </button>
  );
}
