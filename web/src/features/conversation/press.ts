import { type MouseEvent, type PointerEvent, useEffect, useRef } from "react";

const LONG = 400; // ms
const STILL = 10; // px that a finger may move meanwhile

/** Presses that a thing inside has taken for its own. */
const taken = new WeakSet<Event>();

/** What a finger does that stays on something. The press that it also is then does nothing. The innermost one counts. */
export function useLongPress(run: () => void, enabled: boolean) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), from = useRef({ x: 0, y: 0 }), done = useRef(false);
  const end = () => clearTimeout(timer.current);
  useEffect(() => end, []);
  if (!enabled) return {};
  return {
    onPointerDown: (event: PointerEvent) => {
      done.current = false;
      end();
      if (event.pointerType === "mouse" || taken.has(event.nativeEvent)) return;
      taken.add(event.nativeEvent);
      from.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => { done.current = true; run(); }, LONG);
    },
    onPointerMove: ({ clientX, clientY }: PointerEvent) => { if (Math.hypot(clientX - from.current.x, clientY - from.current.y) > STILL) end(); },
    onPointerUp: end,
    onPointerCancel: end, // it scrolls
    onContextMenu: (event: MouseEvent) => event.preventDefault(),
    onClickCapture: (event: MouseEvent) => {
      if (!done.current) return;
      done.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
