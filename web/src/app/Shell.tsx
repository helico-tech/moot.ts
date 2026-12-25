import { useEffect, useMemo, useRef } from "react";
import { Navigate, Outlet, useLocation, useMatch, useOutletContext } from "react-router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Toasts } from "@/components/ui/toast";
import { channelAt } from "@/features/conversation/channels";
import { ConversationSkeleton } from "@/features/conversation/ConversationSkeleton";
import { Commands } from "@/features/palette/Commands";
import { SettingsNav } from "@/features/settings/SettingsNav";
import { pills } from "@/features/sidebar/rows";
import { Sidebar } from "@/features/sidebar/Sidebar";
import { useNarrow, usePhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { type End, isAdmin, type Start, useBoot, useStart, type Way } from "./boot";
import { useHere } from "./here";
import { NotFound } from "./NotFound";
import { Page } from "./Page";
import { Pills } from "./pills";
import { useServer } from "./server";
import { useTrouble } from "./Trouble";

/** The frame of every page: the sidebar and the main area. A phone shows one of them at a time, and its home page is the sidebar. The window itself never scrolls. */
export function Shell() {
  const { pathname } = useLocation(), phone = usePhone(), narrow = useNarrow(), { name } = useServer();
  const inSettings = useMatch("/settings/*") !== null;
  const start = useStart(), { boot, failed, end } = start;
  const list = phone && pathname === "/" && !failed && !end;
  const talk = useMatch("/c/:channel/*"), openId = talk && boot ? channelAt(boot.channels, talk.params.channel)?.id : undefined;
  const { bar, said } = useTrouble(end ? undefined : boot);
  useHere(end ? undefined : boot);
  const frame = useRef<HTMLDivElement>(null);

  /** What is in front: a right pane, or the page. */
  const front = () => frame.current?.querySelector("aside") ?? frame.current?.querySelector("main");

  // A new page takes the focus with it, or it would be lost with what was pressed. Unless the page has put it somewhere itself.
  const at = useRef<string>(undefined);
  useEffect(() => {
    if (at.current === pathname) return;
    const first = at.current === undefined;
    if (first && pathname === "/" && !phone) return; // it goes on to a conversation, and nobody has pressed anything
    at.current = pathname;
    if (!first && !front()?.contains(document.activeElement)) front()?.focus();
  }, [pathname, phone]);

  // What had the focus can be gone when the window crosses to another layout, such as the way back. The other way back is the first thing in front.
  const layout = `${phone} ${narrow}`, was = useRef(layout);
  useEffect(() => {
    if (was.current === layout) return;
    was.current = layout;
    const { activeElement: on, body } = document;
    if (on === body || !on?.checkVisibility({ visibilityProperty: true })) front()?.focus();
  }, [layout]);

  useEffect(() => { if (list) document.title = name; }, [list, name]);

  const all = boot && !end ? pills(boot) : 0, others = boot && !end ? pills(boot, openId) : 0, sums = useMemo(() => ({ all, others }), [all, others]);
  useEffect(() => {
    document.querySelector("link[rel=icon]")?.setAttribute("href", all > 0 ? "/favicon-dot.svg" : "/favicon.svg");
    return () => document.querySelector("link[rel=icon]")?.setAttribute("href", "/favicon.svg");
  }, [all > 0]);

  // Whoever was signed in goes, wherever they are. A page that needs no sign-in stays for who is not.
  if (end && boot) return <ToLogin why={end} />;
  const skip = () => (frame.current?.querySelector<HTMLElement>("main textarea") ?? front())?.focus();
  return (
    <Pills value={sums}>
      <Commands start={start} openId={openId}>
        <div ref={frame} className="flex h-dvh overflow-hidden bg-sidebar pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
          {talk && !phone && <Button onClick={skip} className="absolute top-2 left-2 z-80 not-focus:sr-only">Skip to the conversation</Button>}
          {!phone && !end && <div className="w-64 shrink-0 border-r">{inSettings ? <SettingsNav boot={boot} /> : <Sidebar start={start} openId={openId} />}</div>}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {/* In a conversation it lies over the top of the list, and moves nothing. What it covers it covers on purpose, like a scrim. */}
            {bar && <div role={talk ? "presentation" : undefined} className={cn("shrink-0", talk && "absolute inset-x-0 top-13 z-30", talk?.params["*"] && "lg:right-100")}>{bar}</div>}
            {list ? <main aria-label={name} tabIndex={-1} className="min-h-0 flex-1 outline-none"><Sidebar start={start} openId={openId} /></main> : <Outlet context={start} />}
            {/* Below the header, and on the list of a phone also below the box to search in. */}
            <Toasts className={cn("absolute inset-x-0", list ? (bar ? "top-35" : "top-26") : bar ? "top-24" : "top-15")} />
            <p aria-live="assertive" className="sr-only">{said}</p>
          </div>
        </div>
      </Commands>
    </Pills>
  );
}

/** To the sign-in page, and from there back to this one. Who chose to sign out was going nowhere. */
function ToLogin({ why }: { why: End }) {
  const { pathname, search, hash } = useLocation();
  return <Navigate to="/login" replace state={why === "left" ? null : { from: pathname + search + hash, why } satisfies Way} />;
}

/** Around the pages that need a sign-in and what the server says at the start: `useBoot` has it for them. */
export function Booted() {
  const { boot, failed, end, again } = useOutletContext<Start>();
  if (end) return <ToLogin why={end} />;
  if (boot) return <Outlet context={boot} />;
  return (
    <Page>
      {failed ? (
        <EmptyState
          as="h1"
          icon="warning"
          title="Can’t load your messages"
          text="moot didn’t answer."
          // The button goes, and the focus would go with it.
          action={<Button onClick={(event) => { event.currentTarget.closest("main")?.focus(); again(); }}>Try again</Button>}
        />
      ) : <ConversationSkeleton />}
    </Page>
  );
}

/** Around the pages for admins. For everyone else they are not there, and they go at once when somebody stops being one. */
export function Admins() {
  const boot = useBoot();
  return isAdmin(boot) ? <Outlet context={boot} /> : <NotFound />;
}
