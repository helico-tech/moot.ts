import { gemoji } from "gemoji";
import { type KeyboardEvent, memo, type MouseEvent, startTransition, use, useEffect, useId, useMemo, useRef, useState } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { SearchInput } from "@/components/ui/input";
import { type Emoji, prepare, recentEmoji, searchEmoji, spoken } from "@/lib/emoji";
import { cn } from "@/lib/utils";
import { Picked } from "./picked";

const ALL = prepare(gemoji), byCharacter = new Map(ALL.map((emoji) => [emoji.emoji, emoji]));
type Group = { label: string; items: Emoji[]; /** Which one of all of them its first one is. */ from: number };

/** One after the other, each with its place among all of them. */
function groupsOf(lists: [string, Emoji[]][]): Group[] {
  let from = 0;
  return lists.filter(([, items]) => items.length > 0).map(([label, items]) => {
    const group = { label, items, from };
    from += items.length;
    return group;
  });
}

/** Search, and below it all of them. The field keeps the focus: arrows move in the grid, and Enter picks. */
export default function EmojiGrid() {
  const pick = use(Picked), id = useId(), scroller = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState(""), [at, setAt] = useState(0), [whole, setWhole] = useState(false), [recent] = useState(recentEmoji);
  // What one sees first is there at once, and the rest of the 1 900 a moment later.
  useEffect(() => startTransition(() => setWhole(true)), []);

  // It comes after the popover has looked for something to focus. On a touch screen that would bring the keyboard over the emoji.
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!matchMedia("(pointer: coarse)").matches) search.current?.focus(); }, []);

  const wanted = typed.trim();
  const groups = useMemo(() => {
    if (wanted) return groupsOf([["", searchEmoji(ALL, wanted, recent)]]);
    const sets = Object.entries(Object.groupBy(whole ? ALL : ALL.slice(0, 80), ({ group }) => group)).map(([label, items]): [string, Emoji[]] => [label, items ?? []]);
    return groupsOf([["Recent", recent.flatMap((emoji) => byCharacter.get(emoji) ?? [])], ...sets]);
  }, [wanted, whole, recent]);
  const flat = groups.flatMap(({ items }) => items), now = flat[at];

  const go = (to: number) => {
    setAt(to);
    // A label stays at the top of the list, over what is under it: `scroll-pt` leaves room for it.
    requestAnimationFrame(() => document.getElementById(`${id}-${to}`)?.scrollIntoView({ block: "nearest" }));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === "Enter") { event.preventDefault(); if (now) pick(now.emoji); return; }
    const step = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0, line = key === "ArrowUp" ? -1 : key === "ArrowDown" ? 1 : 0;
    if ((!step && !line) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (step) return go(Math.min(flat.length - 1, Math.max(0, at + step)));
    // As many in a row as there is room for.
    const grid = scroller.current?.querySelector("[data-grid]"), columns = grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 1;
    const rows = groups.flatMap(({ items, from }) => Array.from({ length: Math.ceil(items.length / columns) }, (_, row) => ({ from: from + row * columns, to: Math.min(from + (row + 1) * columns, from + items.length) - 1 })));
    const row = rows.findIndex(({ from, to }) => from <= at && at <= to), next = rows[row + line];
    if (next) go(Math.min(next.from + at - rows[row]!.from, next.to));
  };
  /** Which one the mouse is on. One listener for all of them. */
  const under = ({ target }: MouseEvent) => {
    const index = (target as HTMLElement).closest<HTMLElement>("[data-at]")?.dataset.at;
    return index === undefined ? undefined : Number(index);
  };

  return (
    <>
      <div className="px-4 pt-4 pb-2 max-sm:pt-1">
        <SearchInput
          ref={search}
          aria-label="Search emoji"
          placeholder="Search emoji"
          role="combobox"
          aria-expanded={flat.length > 0}
          aria-controls={flat.length > 0 ? id : undefined}
          aria-activedescendant={now && `${id}-${at}`}
          value={typed}
          onValueChange={(text) => { setTyped(text); setAt(0); if (scroller.current) scroller.current.scrollTop = 0; }}
          onKeyDown={onKeyDown}
        />
      </div>
      {flat.length === 0 ? <div className="flex-1"><EmptyState inline icon="smile" title={`No emoji for “${wanted}”`} /></div> : (
        <div
          ref={scroller}
          id={id}
          role="listbox"
          aria-label="Emoji"
          className="min-h-0 flex-1 scroll-pt-7 scroll-pb-1 overflow-x-hidden overflow-y-auto overscroll-contain -outline-offset-2"
          onMouseDown={(event) => event.preventDefault()} // the field keeps the focus
          onMouseMove={(event) => { const index = under(event); if (index !== undefined && index !== at) setAt(index); }}
          onClick={(event) => { const index = under(event), one = index === undefined ? undefined : flat[index]; if (one) pick(one.emoji); }}
        >
          {groups.map(({ label, items, from }) => <Section key={label} id={id} label={label} items={items} from={from} at={at >= from && at < from + items.length ? at : -1} />)}
        </div>
      )}
      <p aria-hidden="true" className="flex h-9 shrink-0 items-center gap-2 border-t px-4 text-xs text-muted-foreground max-sm:hidden">
        {now && <><span className="text-base text-foreground">{now.emoji}</span><span className="truncate">:{now.names[0]}:</span></>}
      </p>
    </>
  );
}

type SectionProps = { id: string; label: string; items: Emoji[]; from: number; at: number };

const Section = memo(function Section({ id, label, items, from, at }: SectionProps) {
  return (
    <div role="group" aria-label={label || "Found"} className="mx-auto w-72 max-sm:w-[calc(100%-24px)] max-sm:max-w-84">
      {label && <div aria-hidden="true" className="sticky top-0 z-10 flex h-7 items-center bg-popover text-xs font-medium text-muted-foreground">{label}</div>}
      <div data-grid className="grid grid-cols-8 pb-1 max-sm:grid-cols-[repeat(auto-fill,minmax(44px,1fr))]">
        {items.map((emoji, index) => <Cell key={emoji.emoji} id={`${id}-${from + index}`} emoji={emoji} index={from + index} on={from + index === at} />)}
      </div>
    </div>
  );
});

const Cell = memo(function Cell({ id, emoji, index, on }: { id: string; emoji: Emoji; index: number; on: boolean }) {
  return (
    <div id={id} role="option" aria-selected={on} aria-label={spoken(emoji)} data-at={index} className={cn("grid h-9 cursor-default place-items-center rounded-md text-hero select-none max-sm:h-12", on && "bg-selected forced-colors:outline-2 max-sm:bg-transparent")}>
      {emoji.emoji}
    </div>
  );
});
