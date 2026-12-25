import { cn } from "@/lib/utils";

/** Above the first message of a day, and above the first new one: "Today", "New", or both in one: "Today · New". */
export function DayLine({ label, fresh = false }: { label?: string; fresh?: boolean }) {
  const text = [label, fresh && "New"].filter(Boolean).join(" · ");
  return (
    <div className="px-(--gutter) pt-3 pb-1">
      <div
        role="separator"
        aria-label={text}
        className={cn(
          "flex items-center gap-3 text-xs font-medium text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border forced-colors:before:bg-[CanvasText] forced-colors:after:bg-[CanvasText]",
          fresh && "text-link before:bg-brand after:bg-brand",
        )}
      >
        {text}
      </div>
    </div>
  );
}
