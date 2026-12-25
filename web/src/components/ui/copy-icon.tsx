import { useEffect, useState } from "react";
import { copy } from "@/lib/copy";
import { shortcut } from "@/lib/keys";
import { IconButton } from "./icon-button";

type Props = { label: string; text: () => string; tabIndex?: number; className?: string };

/** Copies a text that is on the page already. It says for 2 seconds that it did, or which keys do. */
export function CopyIcon({ label, text, ...props }: Props) {
  const [done, setDone] = useState<boolean>();
  useEffect(() => {
    if (done === undefined) return;
    const timer = setTimeout(() => setDone(undefined), 2000);
    return () => clearTimeout(timer);
  }, [done]);
  const says = done === undefined ? label : done ? "Copied" : `Press ${shortcut("Mod+C")}`;
  return <IconButton size="sm" icon={done ? "check" : "copy"} label={says} onClick={() => void copy(text()).then(setDone)} {...props} />;
}
