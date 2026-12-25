import { useEffect, useEffectEvent, useRef } from "react";
import { call, type Input } from "@/api/client";
import { type Boot, useStream } from "@/api/events";

const OFTEN = 60_000;

/** Tells the server whether you are here (contract, "Presence"): at the start, when you touch something, and when the tab is hidden. */
export function useHere(boot: Boot | undefined) {
  const { rounds } = useStream(), last = useRef(-Infinity), started = boot !== undefined;
  const say = (state: Input<"presence.set">["state"]) => {
    last.current = state === "active" ? Date.now() : -Infinity;
    void call("presence.set", { state }).catch(() => { last.current = -Infinity; }); // the next touch says it again
  };
  // Also to a server that has just started again: it has forgotten it.
  const now = useEffectEvent(() => say(document.hidden ? "away" : "active"));
  useEffect(() => { if (started && rounds > 0) now(); }, [started, rounds]);

  // Another tab of yours was hidden, and said so for you.
  const away = boot !== undefined && !boot.active_user_ids.includes(boot.me.user.id);
  useEffect(() => { if (away) last.current = -Infinity; }, [away]);

  const touch = useEffectEvent(() => { if (!document.hidden && Date.now() - last.current > OFTEN) say("active"); });
  useEffect(() => {
    if (!started) return;
    const act = () => touch(), turn = () => now();
    const signs = ["pointerdown", "keydown", "focus"] as const;
    for (const sign of signs) window.addEventListener(sign, act, { capture: true, passive: true });
    document.addEventListener("visibilitychange", turn);
    return () => {
      for (const sign of signs) window.removeEventListener(sign, act, { capture: true });
      document.removeEventListener("visibilitychange", turn);
    };
  }, [started]);
}
