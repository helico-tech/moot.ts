import { type ClipboardEvent, type KeyboardEvent, type Ref, useId, useImperativeHandle, useRef, useState } from "react";
import type { Schema } from "@/api/client";
import type { Boot } from "@/api/events";
import { completionId, Completions } from "@/components/ui/completions";
import { loadEmoji } from "@/lib/emoji";
import { onApple } from "@/lib/keys";
import { useTouch } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { useSuggestions } from "./suggest";
import { type Asked, askedAt, marked, namedAt } from "./text";

const MARKS: Record<string, string> = { b: "**", i: "_" };

/** Writes over a part of the text as if it were typed, so that undo takes it back. */
function write(box: HTMLTextAreaElement, from: number, to: number, text: string) {
  box.focus();
  box.setSelectionRange(from, to);
  if (from === to && !text) return;
  if (document.execCommand(text ? "insertText" : "delete", false, text)) return;
  box.setRangeText(text, from, to, "end");
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

export type BoxHandle = {
  /** `end`: with the caret after the text, for who opens it to write on. */
  focus: (end?: boolean) => void;
  /** Puts this where the caret is, in place of what is selected. `apart`: with a space before it when a word stands there. */
  insert: (text: string, apart?: boolean) => void;
};

type Props = {
  value: string;
  onValueChange: (value: string) => void;
  channel: Schema<"Channel">;
  boot: Boot;
  /** Its name, for screen readers: "Message #general". */
  label: string;
  placeholder?: string;
  readOnly?: boolean;
  /** Enter, or on a phone nothing: there it makes a new line. */
  onEnter: () => void;
  /** Esc, when no list of completions is open. True: it was for this box, and closes nothing else. */
  onEscape?: () => boolean;
  /** Up, while there is no text. */
  onUp?: () => void;
  onPaste?: (event: ClipboardEvent) => void;
  className?: string;
  ref?: Ref<BoxHandle>;
};

/** Where Markdown is written: it grows with its text, and completes `@`, `#` and `:`. The list of those opens above the nearest `relative` box. */
export function Box({ value, onValueChange, channel, boot, label, placeholder, readOnly = false, onEnter, onEscape, onUp, onPaste, className, ref }: Props) {
  const box = useRef<HTMLTextAreaElement>(null), list = useId(), touch = useTouch();
  const [asked, setAsked] = useState<Asked>(), [closed, setClosed] = useState<number>(), [ready, setReady] = useState<{ word: string; at: number }>();
  const open = asked?.from === closed || readOnly ? undefined : asked;
  const { label: what, rows } = useSuggestions(open, channel, boot);
  const word = open && open.kind + open.word, at = ready?.word === word ? Math.min(ready?.at ?? 0, rows.length - 1) : 0;

  useImperativeHandle(ref, () => ({
    focus: (end = false) => {
      const el = box.current!, { length } = el.value;
      if (end) {
        el.setSelectionRange(length, length);
        setClosed(askedAt(el.value, length)?.from); // nobody asks yet: Enter and Esc are for the box
      }
      el.focus();
      if (end) el.scrollTop = el.scrollHeight;
    },
    insert: (text, apart = false) => {
      const el = box.current!, space = apart && /\S/.test(el.value[el.selectionStart - 1] ?? "") ? " " : "";
      write(el, el.selectionStart, el.selectionEnd, space + text);
    },
  }), []);

  /** Looks at what stands before the caret. */
  const look = () => {
    const el = box.current!, next = el.selectionStart === el.selectionEnd ? askedAt(el.value, el.selectionStart) : undefined;
    setAsked((old) => (old?.kind === next?.kind && old?.from === next?.from && old?.word === next?.word ? old : next));
    if (next?.from !== closed) setClosed(undefined);
  };
  const complete = async () => {
    const el = box.current!, before = el.value, name = namedAt(before, el.selectionStart);
    if (!name) return;
    const to = el.selectionStart, one = (await loadEmoji().catch(() => [])).find(({ names }) => names.includes(name.name));
    if (one && el.value === before && el.selectionStart === to && document.activeElement === el) write(el, name.from, to, one.emoji);
  };
  const pick = (index: number) => {
    const el = box.current!, row = rows[index];
    if (!open || !row) return;
    const to = open.from + 1 + open.word.length, spaced = row.text.endsWith(" ") && /\s/.test(el.value[to] ?? "");
    write(el, open.from, spaced ? to + 1 : to, row.text);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const { key, shiftKey: shift, altKey: alt } = event, mod = onApple ? event.metaKey : event.ctrlKey;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return; // Safari ends a composition before the Enter that ended it
    const did = () => { event.preventDefault(); event.stopPropagation(); };
    if (rows.length > 0 && word !== undefined && !mod && !alt && !shift) {
      const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
      if (step) { did(); return setReady({ word, at: (at + step + rows.length) % rows.length }); }
      if (key === "Enter" || key === "Tab") { did(); return pick(at); }
      if (key === "Escape") { did(); return setClosed(open!.from); }
    }
    const mark = mod && !alt && !shift ? MARKS[key.toLowerCase()] : undefined;
    if (mark && !readOnly) {
      did();
      const el = event.currentTarget, change = marked(el.value, el.selectionStart, el.selectionEnd, mark);
      write(el, change.from, change.to, change.text);
      return el.setSelectionRange(...change.select);
    }
    if (key === "Enter" && !shift && !alt && (!touch || mod)) { event.preventDefault(); return onEnter(); }
    if (key === "ArrowUp" && !value && !shift && !alt && !mod && onUp) { event.preventDefault(); return onUp(); }
    if (key === "Escape" && onEscape?.()) did();
  };

  return (
    <>
      <textarea
        ref={box}
        rows={1}
        dir="auto"
        aria-label={label}
        aria-autocomplete="list"
        aria-controls={rows.length > 0 ? list : undefined}
        aria-activedescendant={rows.length > 0 ? completionId(list, at) : undefined}
        placeholder={placeholder}
        readOnly={readOnly}
        value={value}
        enterKeyHint={touch ? "enter" : "send"}
        onChange={({ target }) => { onValueChange(target.value); look(); void complete(); }}
        onSelect={look}
        onBlur={() => setAsked(undefined)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        className={cn("field-sizing-content block max-h-[40dvh] w-full min-w-0 resize-none overscroll-contain bg-transparent text-base wrap-anywhere outline-none placeholder-shown:overflow-hidden placeholder-shown:whitespace-nowrap placeholder:truncate placeholder:text-faint read-only:text-muted-foreground", className)}
      />
      {rows.length > 0 && open && <Completions id={list} label={what} rows={rows} match={open.word} at={at} onPick={pick} />}
    </>
  );
}
