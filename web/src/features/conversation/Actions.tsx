import { useQueryClient } from "@tanstack/react-query";
import { type Ref, useImperativeHandle, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { call, words } from "@/api/client";
import { type Message, putMessage, putReaction } from "@/api/messages";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuItem, MenuLine } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { Sheet } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toast";
import { EmojiPicker } from "@/features/emoji/EmojiPicker";
import { copy } from "@/lib/copy";
import { moment, time } from "@/lib/format";
import { articleOf, besides, startEditing, stopEditing, useEditing } from "./editing";
import { addressOf, userOf, type Where } from "./where";

const sorry = (error: unknown) => toast(words(error), { kind: "error" });

/** Puts my reaction on a message, or takes it off: here at once, and back when the server says no. */
export function useReact({ me }: Where) {
  const qc = useQueryClient();
  return async (message: Message, emoji: string, on = !message.reactions.some((one) => one.emoji === emoji && one.user_ids.includes(me))) => {
    putReaction(qc, message, emoji, me, on);
    try {
      await call(on ? "message.react" : "message.unreact", { message_id: message.id, emoji });
    } catch (error) {
      putReaction(qc, message, emoji, me, !on);
      sorry(error);
    }
  };
}

/** What one may do with a message. */
export function useActions(message: Message, where: Where) {
  const navigate = useNavigate(), { user_id, thread_id, text, id, files } = message, mine = user_id === where.me, there = message.deleted_at === null;
  const to = `/c/${where.channel}`;
  return {
    /** Opens its thread, whether it has answers or not. */
    thread: () => void navigate(`${to}/t/${thread_id ?? id}`, { state: { from: to } }),
    canReply: there && where.thread === null && where.open,
    canReact: there && where.open,
    canEdit: there && mine && where.open,
    canDelete: there && (mine || where.admin),
    copyText: text === "" && files.length > 0 ? undefined : async () => { if (await copy(text)) toast("Copied."); else sorry(undefined); },
    copyLink: async () => { if (await copy(location.origin + addressOf(message))) toast("Link copied."); else sorry(undefined); },
    edit: () => startEditing(message, where.thread),
  };
}

type Props = {
  message: Message;
  where: Where;
  /** It is on the page: under the mouse, or with the focus. What it opens keeps it there. */
  shown: boolean;
  onDelete: () => void;
  ref?: Ref<ToolbarHandle>;
};
export type ToolbarHandle = { react: () => void };

/** At the top right of a message. */
export function Toolbar({ message, where, shown, onDelete, ref }: Props) {
  const { name } = userOf(where, message.user_id), { canReact, canReply, canEdit, canDelete, ...actions } = useActions(message, where), react = useReact(where);
  const [busy, setBusy] = useState(false), [picking, setPicking] = useState(false);
  useImperativeHandle(ref, () => ({ react: () => { if (canReact) { setBusy(true); setPicking(true); } } }));

  // What was opened from here gives the focus back to the message, unless that went on to something else.
  const closed = (open: boolean) => {
    setBusy(open);
    const on = document.activeElement, article = articleOf(message.id);
    if (!open && article && (on === null || on === document.body || article.contains(on))) article.focus({ preventScroll: true });
  };
  if (!shown && !busy) return null;
  return (
    <div role="toolbar" aria-label={`Actions for ${name}’s message`} className="absolute -top-3.5 right-(--gutter) z-10 flex gap-0.5 rounded-lg border bg-popover p-0.5 shadow-sm">
      {canReact && (
        <Popover
          label="Emoji"
          align="end"
          open={picking}
          onOpenChange={(open) => { if (open) setBusy(true); setPicking(open); }}
          onOpenChangeComplete={closed}
          className="p-0"
          trigger={<IconButton size="sm" icon="smile" label={`React to ${name}’s message`} keys="R" className="data-popup-open:bg-accent" />}
        >
          <EmojiPicker onPick={(emoji) => { setPicking(false); void react(message, emoji, true); }} />
        </Popover>
      )}
      {canReply && <IconButton size="sm" icon="comment" label={`Reply to ${name}’s message in thread`} keys="T" onClick={actions.thread} />}
      <Menu
        align="end"
        onOpenChange={(open) => { if (open) setBusy(true); }}
        onOpenChangeComplete={closed}
        trigger={<IconButton size="sm" icon="more" label={`More for ${name}’s message`} className="data-popup-open:bg-accent" />}
      >
        {actions.copyText && <MenuItem icon="copy" onClick={() => void actions.copyText?.()}>Copy text</MenuItem>}
        <MenuItem icon="link" onClick={() => void actions.copyLink()}>Copy link</MenuItem>
        {canEdit && <MenuItem icon="edit" onClick={actions.edit}>Edit</MenuItem>}
        {canDelete && <MenuLine />}
        {canDelete && <MenuItem icon="trash" danger onClick={onDelete}>Delete</MenuItem>}
      </Menu>
    </div>
  );
}

const SIX = ["👍", "❤️", "😂", "🎉", "👀", "✅"];

type PressedProps = { message: Message; where: Where; open: boolean; onClose: () => void; onDelete: () => void };

/** The same on a phone, for a message that was pressed for a while. */
export function Pressed({ message, where, open, onClose, onDelete }: PressedProps) {
  const { name } = userOf(where, message.user_id), { canReact, canReply, canEdit, canDelete, ...actions } = useActions(message, where), react = useReact(where);
  const [picking, setPicking] = useState(false), editing = useEditing(message.id, where.thread);
  const then = (run: () => unknown) => () => { onClose(); void run(); };
  const row = (icon: "comment" | "copy" | "link" | "edit" | "trash", label: string, run: () => unknown) => (
    <Button key={label} variant="ghost" icon={icon} className={`w-full justify-start gap-3 font-normal max-sm:px-3 ${icon === "trash" ? "text-destructive" : ""}`} onClick={then(run)}>{label}</Button>
  );
  return (
    <>
      <Sheet label={`${name}’s message`} open={open} onOpenChange={(opens) => { if (!opens) onClose(); }} back={editing ? () => articleOf(message.id)?.querySelector("textarea") ?? null : undefined} className="px-1">
        <div className="px-3 pb-2">
          <p className="truncate font-semibold">{name}</p>
          <p className="text-xs text-muted-foreground">{moment(message.created_at)}{message.edited_at !== null && `, edited ${time(message.edited_at)}`}</p>
        </div>
        {canReact && (
          <div className="flex justify-between px-2 pb-1">
            {SIX.map((emoji) => <Button key={emoji} variant="ghost" aria-label={`React with ${emoji}`} className="w-11 text-hero font-semibold max-sm:px-0" onClick={then(() => react(message, emoji))}>{emoji}</Button>)}
            <IconButton icon="smile" label="More emoji" onClick={then(() => setPicking(true))} />
          </div>
        )}
        {canReply && row("comment", "Reply in thread", actions.thread)}
        {actions.copyText && row("copy", "Copy text", actions.copyText)}
        {row("link", "Copy link", actions.copyLink)}
        {canEdit && row("edit", "Edit", actions.edit)}
        {canDelete && row("trash", "Delete", onDelete)}
      </Sheet>
      <Sheet label="Emoji" open={picking} onOpenChange={setPicking} className="px-0">
        <EmojiPicker onPick={(emoji) => { setPicking(false); void react(message, emoji, true); }} />
      </Sheet>
    </>
  );
}

/** Asks before a message goes, and shows which one. */
export function DeleteMessage({ message, open, onClose }: { message: Message; open: boolean; onClose: () => void }) {
  const qc = useQueryClient(), [sending, setSending] = useState(false), { id, text, files } = message, next = useRef<HTMLElement>(null);
  const remove = async () => {
    setSending(true);
    next.current = besides(message); // now: its event can take it away before the answer is here
    try {
      await call("message.delete", { message_id: id });
      stopEditing();
      onClose();
      putMessage(qc, { ...message, text: "", deleted_at: Date.now(), files: [], reactions: [], mentions: [], notifies: [] });
    } catch (error) {
      next.current = null;
      sorry(error);
    }
    setSending(false);
  };
  return (
    <Dialog
      kind="confirm"
      title="Delete this message?"
      text="It goes away for everyone."
      open={open}
      onOpenChange={onClose}
      back={() => next.current ?? articleOf(id) ?? document.querySelector("aside, main")}
      buttons={<><DialogClose /><Button variant="danger" loading={sending} onClick={() => void remove()}>Delete</Button></>}
    >
      <blockquote dir="auto" className="line-clamp-3 border-l-3 border-input pl-3 wrap-anywhere whitespace-pre-line text-muted-foreground">
        {text || files.map(({ name }) => name).join(", ")}
      </blockquote>
    </Dialog>
  );
}
