import { type ReactElement, useEffect, useState } from "react";
import { type Boot, tryNow, useStream } from "@/api/events";
import { PageBar } from "@/components/ui/page-bar";

const PATIENT = 3000, LONG = 30_000; // ms

/** What is wrong with the connection, or that there is a newer moot (ui.md, 5.14): the bar for it, and what a screen reader hears. */
export function useTrouble(boot: Boot | undefined): { bar?: ReactElement; said: string } {
  const { lostAt, retryAt, version } = useStream(), [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (lostAt === null) return;
    const look = () => setNow(Date.now());
    look();
    const timer = setInterval(look, 250);
    return () => clearInterval(timer);
  }, [lostAt]);
  const lost = lostAt !== null && now - lostAt >= PATIENT;

  // Who never heard that it was gone does not hear that it is back.
  const [said, setSaid] = useState("");
  if (lost && said !== "Connection lost") setSaid("Connection lost");
  if (lostAt === null && said === "Connection lost") setSaid("Connected");

  // The page is as old as the first answer that it got.
  const [first, setFirst] = useState(boot?.version);
  if (first === undefined && boot) setFirst(boot.version);

  const left = Math.ceil((retryAt - now) / 1000);
  const bar = !boot ? undefined
    : lost && now - lostAt >= LONG && left > 0 ? <PageBar kind="warn" silent action={{ label: "Try now", run: tryNow }}>{`Can’t reach moot. Trying again in ${left} s.`}</PageBar>
    : lost ? <PageBar kind="warn" busy silent>Reconnecting…</PageBar>
    : first !== undefined && version !== null && version !== first ? <PageBar action={{ label: "Reload", run: () => location.reload() }}>moot was updated.</PageBar>
    : undefined;
  return { bar, said };
}
