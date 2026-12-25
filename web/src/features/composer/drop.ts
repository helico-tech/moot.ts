import { type RefObject, useEffect, useEffectEvent, useState } from "react";

const brings = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/** Files that are dropped anywhere on the page or the pane that `inside` is in. While they are over it: where that is on the screen. */
export function useDrop(inside: RefObject<HTMLElement | null>, onFiles: (files: File[]) => void) {
  const [over, setOver] = useState<DOMRect>(), drop = useEffectEvent(onFiles);
  useEffect(() => {
    const area = inside.current?.closest<HTMLElement>("main, aside");
    if (!area) return;
    const on = (event: DragEvent) => {
      if (!brings(event)) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = "copy";
      if (event.type === "dragenter") setOver(area.getBoundingClientRect());
    };
    // Between two parts of the area it leaves the one for the other.
    const off = (event: DragEvent) => { if (!area.contains(event.relatedTarget as Node | null)) setOver(undefined); };
    const down = (event: DragEvent) => {
      if (!brings(event)) return;
      event.preventDefault();
      setOver(undefined);
      drop([...event.dataTransfer!.files]);
    };
    // Beside it the browser would open the file in place of the app.
    const beside = (event: DragEvent) => {
      if (event.defaultPrevented || !brings(event)) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = "none";
    };
    area.addEventListener("dragenter", on);
    area.addEventListener("dragover", on);
    area.addEventListener("dragleave", off);
    area.addEventListener("drop", down);
    window.addEventListener("dragover", beside);
    window.addEventListener("drop", beside);
    return () => {
      area.removeEventListener("dragenter", on);
      area.removeEventListener("dragover", on);
      area.removeEventListener("dragleave", off);
      area.removeEventListener("drop", down);
      window.removeEventListener("dragover", beside);
      window.removeEventListener("drop", beside);
    };
  }, [inside]);
  return over;
}
