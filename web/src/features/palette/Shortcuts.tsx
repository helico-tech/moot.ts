import { useRef, useState } from "react";
import { SHORTCUTS } from "@/app/keys";
import type { From } from "@/app/lateDialog";
import { Dialog } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";

/** The dialog with every shortcut: `dialog` stands beside what opens it, and `ask` opens it. */
export function useShortcuts() {
  const [open, setOpen] = useState(false), opener = useRef<Element>(null);
  const ask = ({ currentTarget }: From) => { opener.current = currentTarget; setOpen(true); };
  const dialog = (
    <Dialog title="Keyboard shortcuts" open={open} onOpenChange={setOpen} back={() => (opener.current?.isConnected ? opener.current : null)}>
      <div className="flex flex-col gap-5">
        {/* The first one has the focus, so that the arrows scroll them all. */}
        {SHORTCUTS.map(({ place, list }, i) => (
          <div key={place} {...(i === 0 && { tabIndex: 0, role: "group", "aria-label": place })} className="rounded-sm"><table className="w-full text-left">
            <caption className="pb-1 text-left text-xs font-medium text-faint">{place}</caption>
            <thead className="sr-only"><tr><th scope="col">What it does</th><th scope="col">Keys</th></tr></thead>
            <tbody>
              {list.map(({ keys, does }) => (
                <tr key={does} className="border-t">
                  <td className="py-1.5 pr-4">{does}</td>
                  <td className="py-1.5 text-right whitespace-nowrap">
                    {keys.map((one, i) => <span key={one}>{i > 0 && <span className="text-faint">, </span>}<Kbd keys={one} className="text-xs text-muted-foreground" /></span>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ))}
      </div>
    </Dialog>
  );
  return { ask, dialog };
}
