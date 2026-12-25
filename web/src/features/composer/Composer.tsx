import { useQueryClient } from "@tanstack/react-query";
import { type ClipboardEvent, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { call, type Schema } from "@/api/client";
import { type Boot, useTyping } from "@/api/events";
import { IconButton } from "@/components/ui/icon-button";
import { Popover } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { EmojiPicker } from "@/features/emoji/EmojiPicker";
import { draft, keepDraft } from "@/lib/drafts";
import { size } from "@/lib/format";
import { titleOf } from "@/lib/people";
import { usePhone, useTouch } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { Box, type BoxHandle } from "./Box";
import { useDrop } from "./drop";
import { Files } from "./Files";
import { send, useUnsent } from "./outbox";
import { clean, counter, lengthOf } from "./text";
import { MOST, useUploads } from "./upload";

const SAVED = 300; // ms after the last letter
const TYPING = 3000; // ms between two signs that somebody is writing

/** What the window hears when somebody wants to change what they wrote last: the list that has it answers. */
export const EDIT_LAST = "moot:edit-last";
export type EditLast = { channel: number; thread: number | null };

/** "Priya is typing…" */
export function typingLine(names: string[]) {
  const [one, two, ...more] = names.map((name) => name.split(" ")[0]);
  if (!one) return "";
  return more.length > 0 ? "Several people are typing…" : two ? `${one} and ${two} are typing…` : `${one} is typing…`;
}

type Props = {
  channel: Schema<"Channel">;
  boot: Boot;
  /** The message whose thread it writes in. */
  thread?: number;
};

/** Where a message is written, in a conversation or in a thread. */
export function Composer({ channel, boot, thread }: Props) {
  const qc = useQueryClient(), { id } = channel, me = boot.me.user.id, phone = usePhone(), touch = useTouch();
  const [text, setText] = useState(() => draft(id, thread)), [waiting, setWaiting] = useState(false), [picking, setPicking] = useState(false);
  const { files, add, again, remove, clear } = useUploads(), frame = useRef<HTMLDivElement>(null), box = useRef<BoxHandle>(null), picker = useRef<HTMLInputElement>(null);
  useUnsent(qc, me, id, thread ?? null);

  const name = titleOf(channel, boot), label = thread === undefined ? `Message ${name}` : "Reply in thread", to = thread === undefined ? "" : " to thread";
  const ready = clean(text), length = lengthOf(ready), says = counter(length, boot.max_message), long = length > boot.max_message;
  const nothing = !ready && files.length === 0;

  // Whoever comes here writes. On a touch screen that would bring the keyboard over half of what there is to read.
  // Before anything is painted, or it would take the focus from who has moved it since.
  useLayoutEffect(() => { if (!matchMedia("(pointer: coarse)").matches) box.current?.focus(true); }, []);

  // A moment after the last letter, and at once when the page goes.
  const save = useEffectEvent(() => keepDraft(text, id, thread));
  useEffect(() => {
    const timer = setTimeout(save, SAVED);
    return () => clearTimeout(timer);
  }, [text]);
  const latest = useRef(text);
  useEffect(() => { latest.current = text; }, [text]);
  useEffect(() => {
    const now = () => keepDraft(latest.current, id, thread);
    window.addEventListener("pagehide", now);
    return () => { window.removeEventListener("pagehide", now); now(); };
  }, [id, thread]);

  const typed = useRef(0);
  const write = (next: string) => {
    setText(next);
    if (thread !== undefined || !next.trim() || Date.now() - typed.current < TYPING) return;
    typed.current = Date.now();
    call("typing.start", { channel: id }).catch(() => {}); // the next letters say it again
  };

  const go = () => {
    send(qc, { user: me, channel: id, thread: thread ?? null, text: ready, files: files.flatMap(({ done }) => done ?? []) });
    setWaiting(false);
    setText("");
    keepDraft("", id, thread);
    clear();
  };
  const submit = () => {
    if (nothing || long || waiting) return;
    if (files.every(({ done }) => done)) return go();
    setWaiting(true); // it goes when the last file is in
    for (const file of files) if (file.failed) again(file);
  };
  const landed = useEffectEvent(() => {
    if (!waiting) return;
    if (files.some(({ failed }) => failed)) setWaiting(false);
    else if (files.every(({ done }) => done)) { if (nothing) setWaiting(false); else go(); }
  });
  useEffect(() => landed(), [files]);

  const attach = (more: File[]) => {
    if (waiting) return;
    const fits = more.filter(({ size }) => size <= boot.max_upload), room = MOST - files.length;
    for (const file of more) if (!fits.includes(file)) toast(`${file.name} is too big. The limit is ${size(boot.max_upload)}.`, { kind: "error" });
    if (fits.length > room) toast(`You can add ${MOST} files at a time.`, { kind: "error" });
    if (fits.length > 0 && room > 0) add(fits.slice(0, room));
    if (!touch) box.current?.focus();
  };
  const over = useDrop(frame, attach);
  const paste = (event: ClipboardEvent) => {
    const { files, types } = event.clipboardData;
    // Cells of a spreadsheet come as a text and as a picture of it. They are meant as the text.
    if (files.length === 0 || (types.includes("text/plain") && types.includes("text/html"))) return;
    event.preventDefault();
    attach([...files]);
  };

  const line = <Line channel={channel} boot={boot} thread={thread} says={says} long={long} hint={!touch && text !== ""} />;
  const place = "max-sm:col-start-(--at) max-sm:row-start-2";
  return (
    <div ref={frame} className="relative shrink-0 px-(--gutter) max-sm:pb-2">
      {phone && line}
      <div
        data-slot="composer"
        role="group"
        aria-label={label}
        className={cn(
          "relative grid grid-cols-[auto_auto_auto_1fr_auto] items-center gap-x-1 rounded-lg border border-input bg-card px-2 pt-2 pb-1.5 transition-colors focus-within:border-control",
          "max-sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] max-sm:items-end max-sm:gap-x-0 max-sm:rounded-[22px] max-sm:p-0",
        )}
      >
        <div className="col-span-full"><Files files={files} onAgain={again} onRemove={remove} /></div>
        <div className="col-span-full pb-2 max-sm:-my-px max-sm:col-span-1 max-sm:col-start-2 max-sm:row-start-2 max-sm:pb-0">
          <Box
            ref={box}
            value={text}
            onValueChange={write}
            channel={channel}
            boot={boot}
            label={label}
            placeholder={thread === undefined ? label : "Reply…"}
            readOnly={waiting}
            onEnter={submit}
            onEscape={() => { if (waiting) setWaiting(false); return waiting; }}
            onUp={() => { if (files.length === 0) window.dispatchEvent(new CustomEvent<EditLast>(EDIT_LAST, { detail: { channel: id, thread: thread ?? null } })); }}
            onPaste={paste}
            className="px-1 py-px max-sm:min-h-11 max-sm:px-0 max-sm:py-2.5"
          />
        </div>
        <input ref={picker} type="file" multiple hidden onChange={({ target }) => { attach([...(target.files ?? [])]); target.value = ""; }} />
        <IconButton icon="paperclip" size="sm" label={`Add files${to}`} className={cn(place, "max-sm:-my-px max-sm:-ml-px max-sm:rounded-full max-sm:[--at:1]")} onClick={() => picker.current?.click()} />
        <Popover
          label="Emoji"
          align="start"
          open={picking}
          onOpenChange={setPicking}
          className="p-0"
          trigger={<IconButton icon="smile" size="sm" label={`Add an emoji${to}`} className={cn(place, "data-popup-open:bg-accent max-sm:-my-px max-sm:rounded-full max-sm:[--at:3]")} />}
        >
          <EmojiPicker onPick={(emoji) => { setPicking(false); requestAnimationFrame(() => box.current?.insert(emoji)); }} />
        </Popover>
        <IconButton icon="at" size="sm" label={`Mention someone${to}`} className="max-sm:hidden" onClick={() => box.current?.insert("@", true)} />
        <span className="max-sm:hidden" />
        <IconButton
          icon="send"
          size="sm"
          variant="primary"
          label={`Send${to}`}
          loading={waiting}
          disabled={nothing || long}
          className={cn(place, "max-sm:-my-px max-sm:-mr-px max-sm:rounded-full max-sm:[--at:4]")}
          onMouseDown={(event) => event.preventDefault()} // the box keeps the focus, and a phone its keyboard
          onClick={submit}
        />
      </div>
      {!phone && line}
      {over && (
        <div style={{ left: over.left, top: over.top, width: over.width, height: over.height }} className="pointer-events-none fixed z-50 p-2">
          <div className="relative grid size-full place-items-center rounded-lg border-2 border-dashed border-brand">
            <div className="absolute inset-0 rounded-lg bg-background opacity-85" />
            <p className="relative rounded-md bg-popover px-4 py-2 text-base font-medium shadow-md">{`Drop files to add them to ${thread === undefined ? name : "the thread"}`}</p>
          </div>
        </div>
      )}
    </div>
  );
}

type LineProps = { channel: Schema<"Channel">; boot: Boot; thread: number | undefined; says: string | undefined; long: boolean; hint: boolean };

/** Below the box, always there: who is writing, and how much room is left. On a phone it lies over the list, and only when it says something. */
function Line({ channel, boot, thread, says, long, hint }: LineProps) {
  const typing = useTyping(channel.id), names = boot.users.filter(({ id }) => typing.includes(id) && id !== boot.me.user.id).map(({ name }) => name);
  const who = thread === undefined ? typingLine(names) : "";
  return (
    <div className={cn("flex h-6 items-center justify-between gap-3 px-1 text-xs text-muted-foreground max-sm:absolute max-sm:inset-x-0 max-sm:bottom-full max-sm:z-10 max-sm:bg-background max-sm:px-(--gutter)", !who && !says && "max-sm:hidden")}>
      <span data-slot="typing" className="truncate">{who}</span>
      {says ? <span role="status" className={cn("shrink-0 tabular-nums", long && "text-destructive")}>{says}</span> : hint && <span className="shrink-0 text-faint max-sm:hidden">Shift+Enter for a new line</span>}
    </div>
  );
}
