import { use, useEffect, useRef, useState } from "react";
import { UNSAFE_NavigationContext } from "react-router";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { hearFirst } from "./back";

const place = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/**
 * Asks before a page is left with `changes` on it: by a link, by the browser's Back, and by closing the tab, where the browser
 * asks itself. By hand, because React Router's own `useBlocker` works only with its data routers.
 */
export function useStay(changes: boolean) {
  const { navigator } = use(UNSAFE_NavigationContext), [go, setGo] = useState<{ on: () => void }>(), [open, setOpen] = useState(false), leaves = useRef(false);

  useEffect(() => {
    if (!changes) return;
    const { push, replace, go } = navigator, here = place();
    const ask = (on: () => void) => {
      if (leaves.current) return on();
      setGo({ on });
      setOpen(true);
    };
    navigator.push = (...to) => ask(() => push(...to));
    navigator.replace = (...to) => ask(() => replace(...to));
    navigator.go = (steps) => ask(() => go(steps));
    let returning = false;
    // The browser has gone back already. It comes here again before the app has heard of it, and then the person is asked.
    const back = (event: PopStateEvent) => {
      const steps = place() - here;
      if (leaves.current) return;
      event.stopImmediatePropagation();
      if (returning || steps === 0) { returning = false; return; }
      returning = true;
      window.history.go(-steps);
      ask(() => window.history.go(steps));
    };
    const close = (event: BeforeUnloadEvent) => event.preventDefault();
    const enough = hearFirst(back);
    window.addEventListener("beforeunload", close);
    return () => {
      Object.assign(navigator, { push, replace, go });
      enough();
      window.removeEventListener("beforeunload", close);
    };
  }, [changes, navigator]);

  return (
    <Dialog
      kind="confirm"
      title="Leave without saving?"
      open={open}
      onOpenChange={setOpen}
      buttons={<><DialogClose>Stay</DialogClose><Button variant="danger" onClick={() => { leaves.current = true; setOpen(false); go?.on(); }}>Leave</Button></>}
    />
  );
}
