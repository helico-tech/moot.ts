import { Dialog as Base } from "@base-ui/react/dialog";
import { type ReactNode, use, useEffect, useEffectEvent } from "react";
import { cn } from "@/lib/utils";
import { IconButton } from "./icon-button";
import { alone, Layer } from "./layer";

export const ON_DARK = "text-primary-foreground hover:bg-primary-foreground/15 active:bg-primary-foreground/25 focus-visible:outline-primary-foreground";

type Props = {
  title: string;
  /** Under the title. */
  text: string;
  open: boolean;
  onClose: () => void;
  /** Beside the ✕. */
  actions?: ReactNode;
  /** Goes to the one before it, or the one after it. Without one there is no other. */
  onStep?: (step: 1 | -1) => void;
  children: ReactNode;
};

/** Something to look at, over the whole window. A press beside it closes it. */
export function Viewer({ title, text, open, onClose, actions, onStep, children }: Props) {
  // On the window: the arrows work from the first moment, also before the focus has come.
  const step = useEffectEvent((event: KeyboardEvent) => {
    const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!by || !onStep || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    onStep(by);
  });
  useEffect(() => {
    if (!open) return;
    const press = (event: KeyboardEvent) => step(event);
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [open]);
  return (
    <Base.Root open={open} onOpenChange={onClose}>
      <Base.Portal container={use(Layer)}>
        <Base.Popup
          render={alone}
          data-slot="viewer"
          className="fixed inset-0 z-50 flex flex-col bg-scrim-image pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-sm text-primary-foreground transition-opacity duration-(--base) outline-none data-ending-style:opacity-0 data-starting-style:opacity-0"
        >
          <header className="flex h-13 shrink-0 items-center gap-1 px-(--gutter)">
            <div className="mr-auto min-w-0">
              <Base.Title title={title} className="truncate font-medium">{title}</Base.Title>
              <Base.Description title={text} className="truncate text-xs">{text}</Base.Description>
            </div>
            {actions}
            <Base.Close render={<IconButton icon="close" label="Close" className={ON_DARK} />} />
          </header>
          <div onClick={({ target, currentTarget }) => { if (target === currentTarget) onClose(); }} className="relative flex min-h-0 flex-1 items-center justify-center p-4 pt-0">
            {children}
            {onStep && <IconButton icon="chevron-left" label="Previous picture" className={cn(ON_DARK, "absolute left-3 rounded-full bg-scrim-image")} onClick={() => onStep(-1)} />}
            {onStep && <IconButton icon="chevron-right" label="Next picture" className={cn(ON_DARK, "absolute right-3 rounded-full bg-scrim-image")} onClick={() => onStep(1)} />}
          </div>
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}

/** A link that looks like a button of its bar. */
export const ViewerDownload = ({ href, name }: { href: string; name: string }) => <IconButton icon="download" label="Download" nativeButton={false} render={<a href={href} download={name} />} className={ON_DARK} />;
