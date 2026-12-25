import { type FocusEvent, type KeyboardEvent, use, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate } from "react-router";
import type { Schema } from "@/api/client";
import type { Boot } from "@/api/events";
import type { Start } from "@/app/boot";
import { useServer } from "@/app/server";
import { Avatar } from "@/components/ui/avatar";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { Kbd } from "@/components/ui/kbd";
import { Menu, MenuItem, MenuLine, MenuNote } from "@/components/ui/menu";
import { NavItem } from "@/components/ui/nav-item";
import { SectionLabel } from "@/components/ui/section-label";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { type Channel, channelIcon, listed } from "@/features/conversation/channels";
import { CommandsContext } from "@/features/palette/context";
import { Settings } from "@/features/settings/pages";
import { dotOf, nameOf, othersIn } from "@/lib/people";
import { usePhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { directs, folded, look } from "./rows";

/** The mark and the workspace's name. */
function Workspace(props: ButtonProps) {
  const { name, isPending } = useServer();
  return (
    <Tooltip text={name} side="right" whenCut>
      {/* 4 px around the mark, one of them the border. The name then starts where the names of the rows below it do. */}
      <Button variant="ghost" aria-label={isPending ? "Loading" : undefined} aria-busy={isPending} className="max-w-full min-w-0 gap-2 pr-2 pl-[3px] font-semibold data-popup-open:bg-accent max-sm:pr-2 max-sm:pl-[3px]" {...props}>
        <img src="/favicon.svg" alt="" className="size-6" />
        {isPending ? <Skeleton className="w-24" /> : <span className="truncate">{name}</span>}
        <Icon name="chevron-down" className="text-muted-foreground" />
      </Button>
    </Tooltip>
  );
}

type YouProps = ButtonProps & { user: Schema<"User">; presence: "active" | "away" | undefined; faceOnly: boolean };

/** Your face, and beside it your name with your status below. */
function You({ user, presence, faceOnly, className, ...props }: YouProps) {
  const { name, status } = user;
  return (
    <Tooltip text={status ? `${name}, ${status}` : name} side="right" whenCut>
      <Button
        variant="ghost" size="lg"
        // The face stands below the mark of the workspace.
        className={cn("data-popup-open:bg-accent", faceOnly ? "aspect-square px-0 max-sm:px-0" : "min-w-0 flex-1 justify-start gap-2 pr-2 pl-[3px]", className)}
        {...props}
      >
        <Avatar user={user} size={faceOnly ? 28 : 36} presence={presence} />
        {faceOnly ? <span className="sr-only">{name}</span> : (
          <span className="grid min-w-0 text-left">
            <span className="truncate">{name}</span>
            {/* The menu says it too, so a screen reader hears the name alone. */}
            <span aria-hidden={!status} className={cn("truncate text-xs font-normal", status ? "text-muted-foreground" : "text-faint")}>{status || "Set a status"}</span>
          </span>
        )}
      </Button>
    </Tooltip>
  );
}

/** Opens the palette. It looks like the field that it leads to. */
const Search = () => {
  const { palette } = use(CommandsContext);
  return (
    <Button
      onClick={palette}
      className="w-full justify-start gap-2 px-2 font-normal text-faint max-sm:px-3"
    >
      <Icon name="search" className="text-muted-foreground max-sm:size-5" />
      <span className="flex-1 truncate text-left">Jump to or search</span>
      <span aria-hidden className="max-sm:hidden"><Kbd keys="Mod+K" /></span>
    </Button>
  );
};

/** All rows together are one stop for Tab: the open conversation, or where one was last. The arrows go from one to the next. */
function useOneStop() {
  const box = useRef<HTMLDivElement>(null), last = useRef<Element>(null);
  const rows = () => [...(box.current?.querySelectorAll<HTMLElement>("[data-slot=nav-item]") ?? [])];
  const settle = () => {
    const all = rows(), stop = all.find((row) => row === last.current) ?? all.find((row) => row.getAttribute("aria-current") === "page") ?? all[0];
    for (const row of all) row.tabIndex = row === stop ? 0 : -1;
  };
  useLayoutEffect(settle);
  const onFocus = ({ target }: FocusEvent) => { last.current = target.closest("[data-slot=nav-item]"); settle(); };
  const onBlur = ({ relatedTarget }: FocusEvent) => { if (!box.current?.contains(relatedTarget)) { last.current = null; settle(); } };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const all = rows(), at = all.findIndex((row) => row === document.activeElement);
    const to = at < 0 ? undefined : { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: all.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    all[to]?.focus();
  };
  return { ref: box, onFocus, onBlur, onKeyDown };
}

/** The left column; on a phone the home page. */
export function Sidebar({ start: { boot, failed, signOut }, openId }: { start: Start; openId: number | undefined }) {
  const navigate = useNavigate(), { pathname } = useLocation(), { version } = useServer(), phone = usePhone(), stop = useOneStop();
  const { invite, shortcuts } = use(CommandsContext);
  const to = (path: string) => () => void navigate(path, { state: { from: pathname } });
  const ahead = (open: boolean) => { if (open) Settings.fetch(); }; // it is there before the press on it
  const yours = boot && (
    <Menu align={phone ? "end" : "start"} onOpenChange={ahead} trigger={<You user={boot.me.user} presence={dotOf(boot.me.user, boot)} faceOnly={phone} />}>
      <MenuItem icon="smile" onClick={to("/settings/profile#status")}>Set a status</MenuItem>
      <MenuItem icon="settings" onClick={to("/settings")}>Settings</MenuItem>
      <MenuItem icon="leave" onClick={signOut}>Sign out</MenuItem>
    </Menu>
  );
  return (
    <nav aria-label="Channels and direct messages" className="flex h-full flex-col">
      <div className="flex h-13 shrink-0 items-center justify-between gap-2 px-2">
        <Menu onOpenChange={ahead} trigger={<Workspace />}>
          {boot && <MenuItem icon="plus" onClick={invite}>Invite people</MenuItem>}
          {boot && <MenuItem icon="users" onClick={to("/settings/people")}>People</MenuItem>}
          {boot && <MenuItem icon="search" onClick={to("/channels")}>Browse channels</MenuItem>}
          <MenuItem icon="settings" onClick={to("/settings")}>Settings</MenuItem>
          {boot && <MenuItem icon="info" onClick={shortcuts}>Keyboard shortcuts</MenuItem>}
          {version && <><MenuLine /><MenuNote>{`moot ${version}`}</MenuNote></>}
        </Menu>
        {phone && yours}
      </div>
      {/* Its place is there from the start, or the rows would jump when it comes. */}
      <div className="h-8 shrink-0 px-2 max-sm:h-11">{boot ? <Search /> : !failed && <Skeleton shape="block" className="h-full" />}</div>
      <div {...stop} className="min-h-0 flex-1 overflow-y-auto pb-[max(8px,env(safe-area-inset-bottom))]">
        {boot ? <Conversations boot={boot} openId={openId} /> : !failed && (
          <Loading className="mt-2 px-4">
            {["w-1/2", "w-3/5", "w-4/5", "w-2/3", "w-1/2", "w-3/4", "w-3/5", "w-2/3"].map((width, i) => (
              <div key={i} className="flex h-7 items-center max-sm:h-11"><Skeleton className={width} /></div>
            ))}
          </Loading>
        )}
      </div>
      {!phone && !failed && (
        <div className="shrink-0 pb-[env(safe-area-inset-bottom)]">
          <div className="flex h-15 items-center gap-1 border-t px-2">
            {yours ? (
              <>{yours}<IconButton icon="settings" label="Settings" onClick={to("/settings")} /></>
            ) : <Loading className="flex items-center gap-2 pl-1"><Skeleton shape="circle" className="size-9" /><Skeleton className="w-24" /></Loading>}
          </div>
        </div>
      )}
    </nav>
  );
}

function Conversations({ boot, openId }: { boot: Boot; openId: number | undefined }) {
  const { newChannel, newMessage, invite } = use(CommandsContext), { pathname } = useLocation();
  const [all, setAll] = useState(false), list = useRef<HTMLUListElement>(null);
  const direct = directs(boot, openId), shown = all ? direct : folded(direct, boot, openId), more = direct.length - shown.length;
  // The button goes, and the focus would go with it: the first one that it brings has it then.
  const showAll = () => {
    const before = new Set(shown.map(({ id }) => id)), first = direct.findIndex(({ id }) => !before.has(id));
    flushSync(() => setAll(true));
    list.current?.children[first]?.querySelector("a")?.focus();
  };
  const row = (channel: Channel) => ({ name: nameOf(channel, boot), to: `/c/${channel.id}`, selected: channel.id === openId, ...look(channel, boot) });
  return (
    <>
      {/* A group: its button is also on the page of all channels. */}
      <div role="group" aria-label="Channels" className="px-2">
        <SectionLabel action={<IconButton icon="plus" label="New channel" size="sm" onClick={newChannel} />}>Channels</SectionLabel>
        <ul>
          {listed(boot).map((channel) => <li key={channel.id}><NavItem icon={channelIcon(channel)} {...row(channel)} /></li>)}
          <li><NavItem icon="search" name="Browse channels" to="/channels" selected={pathname === "/channels"} /></li>
        </ul>
      </div>
      <div role="group" aria-label="Direct messages" className="px-2">
        <SectionLabel action={<IconButton icon="plus" label="New message" keys="Mod+Shift+K" size="sm" onClick={newMessage} />}>Direct messages</SectionLabel>
        <ul ref={list}>
          {shown.map((channel) => {
            const [first, ...others] = othersIn(channel, boot);
            return <li key={channel.id}><NavItem user={first} presence={first && others.length === 0 ? dotOf(first, boot) : undefined} {...row(channel)} /></li>;
          })}
          {more > 0 && <li><NavItem icon="chevron-down" name={`Show ${more} more`} onClick={showAll} /></li>}
        </ul>
      </div>
      <ul className="mt-2 px-2"><li><NavItem icon="plus" name="Invite people" onClick={invite} /></li></ul>
    </>
  );
}
