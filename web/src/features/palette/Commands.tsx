import { type ReactNode, type Ref, useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { Boot } from "@/api/events";
import { moveArea } from "@/app/areas";
import type { Start } from "@/app/boot";
import { KEYS } from "@/app/keys";
import { useChannelForm } from "@/features/channels/ChannelForm";
import { useInvite } from "@/features/invites/InvitePeople";
import { useNewMessage } from "@/features/people/NewMessage";
import { neighbour } from "@/features/sidebar/rows";
import { pressed } from "@/lib/keys";
import { type Commands as All, CommandsContext, type From } from "./context";
import { Palette } from "./Palette";
import { useShortcuts } from "./Shortcuts";

type Props = {
  start: Start;
  /** The conversation that is open. */
  openId: number | undefined;
  children: ReactNode;
};

/** Around the app's frame: what opens from anywhere, and the shortcuts that work everywhere. */
export function Commands({ start: { boot, end, signOut }, openId, children }: Props) {
  const own = useRef<All>(null);
  const commands = useMemo((): All => {
    const open = (what: keyof All) => (from: From) => own.current?.[what](from);
    return { palette: open("palette"), newMessage: open("newMessage"), newChannel: open("newChannel"), invite: open("invite"), shortcuts: open("shortcuts") };
  }, []);
  return (
    <CommandsContext value={commands}>
      {children}
      {boot && !end && <Dialogs ref={own} boot={boot} openId={openId} signOut={signOut} />}
    </CommandsContext>
  );
}

function Dialogs({ ref, boot, openId, signOut }: { ref: Ref<All>; boot: Boot; openId: number | undefined; signOut: () => void }) {
  const { ask: newChannel, dialog: channelDialog } = useChannelForm(), { invite, dialog: inviteDialog } = useInvite();
  const { ask: newMessage, dialog: messageDialog } = useNewMessage(boot), { ask: shortcuts, dialog: shortcutsDialog } = useShortcuts();
  const navigate = useNavigate(), { pathname } = useLocation(), [open, setOpen] = useState(false), [opener, setOpener] = useState<Element | null>(null);
  const palette = ({ currentTarget }: From) => { setOpener(currentTarget); setOpen(true); };
  const commands: All = { palette, newMessage, newChannel, invite, shortcuts };
  useImperativeHandle(ref, () => commands);

  const [recent, setRecent] = useState<number[]>([]);
  if (openId !== undefined && recent[0] !== openId) setRecent([openId, ...recent.filter((id) => id !== openId)]);

  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const is = (keys: string) => pressed(event, keys);
    const from = { currentTarget: document.activeElement ?? document.body };
    const go = (run: () => void) => { event.preventDefault(); run(); };
    if (open && is(KEYS.palette)) return go(() => setOpen(false));
    if (document.querySelector("[data-slot=palette], [data-slot=dialog], [data-slot=sheet]")) return; // the page behind it waits
    if (is(KEYS.palette)) return go(() => palette(from));
    if (is(KEYS.newMessage)) return go(() => newMessage(from));
    if (is(KEYS.shortcuts)) return go(() => shortcuts(from));
    if (is(KEYS.search)) {
      const field = document.getElementById("search");
      if (field && field === document.activeElement) return; // again: the browser's own
      return go(() => { if (field) field.focus(); else void navigate("/search", { state: { from: pathname } }); });
    }
    for (const [keys, step, unread] of [[KEYS.previous, -1, false], [KEYS.next, 1, false], [KEYS.previousUnread, -1, true], [KEYS.nextUnread, 1, true]] as const) {
      if (is(keys)) return go(() => {
        const to = neighbour(boot, openId, step, unread);
        if (to) void navigate(`/c/${to.id}`, { state: { from: pathname } });
      });
    }
    if (document.querySelector("[data-slot=toast]:not([data-ending-style])")) return; // F6 is for that one
    if (is(KEYS.nextArea)) go(() => moveArea(1));
    else if (is(KEYS.previousArea)) go(() => moveArea(-1));
  });
  useEffect(() => {
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  return (
    <>
      <Palette boot={boot} open={open} onClose={() => setOpen(false)} opener={opener} commands={commands} recent={recent} signOut={signOut} />
      {channelDialog}
      {inviteDialog}
      {messageDialog}
      {shortcutsDialog}
    </>
  );
}
