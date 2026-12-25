import { type ReactNode, useEffect, useEffectEvent } from "react";
import { Link } from "react-router";
import { IconButton } from "@/components/ui/icon-button";
import { useNarrow } from "@/lib/phone";
import { useLeave } from "./Page";
import { Pane } from "./Pane";

type Props = {
  title: string;
  /** The conversation it belongs to: "#general". */
  of: string;
  /** Where that is. The pane closes to there. */
  to: string;
  /** Its name in the header is a link to it. */
  linked?: boolean;
  /** Where the arrow leads, when this was opened from another pane. */
  back?: { label: string; to: string };
  children: ReactNode;
};

/** What the main area has to be while a right pane is open: in a narrow window that lies over it. It keeps its place in the list. */
export const BEHIND = "max-lg:invisible";

/** Beside the conversation, or over it when there is no room. It has a route of its own, so the browser's Back closes it too. */
export function RightPane({ title, of, to, linked = false, back, children }: Props) {
  const narrow = useNarrow(), close = useLeave(to), goBack = useLeave(back?.to ?? to), Title = narrow ? "h1" : "h2";
  // A menu or a dialog above it stops its Esc before it gets here.
  const onKey = useEffectEvent((event: KeyboardEvent) => { if (event.key === "Escape" && !event.isComposing) close(); });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <aside
      aria-label={`${title} in ${of}`}
      tabIndex={-1}
      className="flex min-h-0 flex-col bg-background pb-[env(safe-area-inset-bottom)] outline-none max-lg:absolute max-lg:inset-0 max-lg:z-20 lg:w-100 lg:shrink-0 lg:border-l"
    >
      <header data-slot="page-header" className="flex h-13 shrink-0 items-center gap-1 border-b px-(--gutter)">
        {/* One button, so that it keeps the focus when the window changes. The arrow stands where that of a page does. */}
        <IconButton
          icon={narrow ? "chevron-left" : "close"}
          label={narrow ? (back?.label ?? `Back to ${of}`) : "Close"}
          onClick={narrow ? goBack : close}
          className={narrow ? "-mr-1 -ml-2 max-sm:-ml-3 max-sm:justify-start max-sm:pl-[5px]" : "order-last -mr-2"}
        />
        {back && !narrow && <IconButton icon="chevron-left" label={back.label} onClick={goBack} className="-ml-2" />}
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <Title className="shrink-0 text-title">{title}</Title>
          {linked ? <Link to={to} title={of} className="-mx-1 -my-1 truncate rounded-sm px-1 py-1 text-xs text-muted-foreground hover:text-foreground hover:underline max-sm:-my-3.5 max-sm:py-3.5">{of}</Link>
            : <p title={of} className="truncate text-xs text-muted-foreground">{of}</p>}
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col"><Pane as="h2">{children}</Pane></div>
    </aside>
  );
}
