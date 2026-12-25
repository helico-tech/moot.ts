import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { Avatar, type Face } from "./avatar";
import { Icon, type IconName } from "./icon";
import { Found, found } from "./layer";

export type Completion = {
  id: string;
  label: string;
  /** Beside the label: a handle, or "not in this channel". */
  note?: string;
  /** What stands before it: one of these. */
  user?: Face;
  icon?: IconName;
  emoji?: string;
};

/** The names of the rows, for the text box: it keeps the focus and says with `aria-activedescendant` which one is ready. */
export const completionId = (list: string, index: number) => `${list}-${index}`;

type Props = {
  id: string;
  /** Its name, for screen readers: "People". */
  label: string;
  rows: Completion[];
  /** What was typed. Its letters are bold. */
  match: string;
  /** The one that is ready for Enter. */
  at: number;
  onPick: (index: number) => void;
};

/** What a word can become, above the text box that it is typed in: up to 8 rows, and on a phone as wide as the screen. */
export function Completions({ id, label, rows, match, at, onPick }: Props) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: "nearest" }); }, [at, rows]);
  return (
    <div
      ref={list}
      id={id}
      role="listbox"
      aria-label={label}
      data-slot="completions"
      tabIndex={0} // it scrolls. Nobody comes here with Tab: that picks, and without the focus in the text box it is gone
      onMouseDown={(event) => event.preventDefault()} // the text box keeps the focus
      className="absolute bottom-full left-0 z-30 mb-2 max-h-[298px] w-full max-w-100 scroll-py-1 overflow-y-auto overscroll-contain rounded-lg border bg-popover p-1 text-sm shadow-md max-sm:-inset-x-(--gutter) max-sm:max-h-[min(362px,45dvh)] max-sm:w-auto max-sm:max-w-none max-sm:rounded-none max-sm:border-x-0"
    >
      {rows.map(({ id: key, label, note, user, icon, emoji }, index) => (
        <div key={key} id={completionId(id, index)} role="option" aria-selected={index === at} data-highlighted={index === at ? "" : undefined} onClick={() => onPick(index)} className={cn(found, index !== at && "hover:bg-accent")}>
          <span aria-hidden="true" className="grid w-5 shrink-0 place-items-center text-muted-foreground">
            {user ? <Avatar user={user} size={20} /> : icon ? <Icon name={icon} className="max-sm:size-5" /> : <span className="text-base text-foreground">{emoji}</span>}
          </span>
          <Found name={label} note={note} match={match} />
        </div>
      ))}
    </div>
  );
}
