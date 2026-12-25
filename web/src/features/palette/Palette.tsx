import { Dialog as Base } from "@base-ui/react/dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { use, useEffect, useEffectEvent, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { Boot } from "@/api/events";
import { KEYS } from "@/app/keys";
import type { From } from "@/app/lateDialog";
import { setTheme, type Theme, useTheme } from "@/app/theme";
import { type Command, type CommandGroup, CommandInput, CommandList } from "@/components/ui/command-list";
import type { IconName } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { alone, scrim } from "@/components/ui/layer";
import { type Channel, channelIcon, channelList } from "@/features/conversation/channels";
import { openDm } from "@/features/people/openDm";
import { conversations, isNew } from "@/features/sidebar/rows";
import { useFinder } from "@/lib/find";
import { pressed } from "@/lib/keys";
import { choices, nameOf, othersIn } from "@/lib/people";
import { cn } from "@/lib/utils";
import { fit } from "./best";
import { type Commands, CommandsContext } from "./context";

/** `leaves`: something else has the focus after it, a page or a dialog. */
type Action = Command & { run: () => void; leaves?: boolean };

type Props = {
  boot: Boot;
  /** The conversations that were open in this window, the last one first. */
  recent: number[];
  signOut: () => void;
};

const RECENT = 8;
const THEMES: { theme: Theme; icon: IconName }[] = [{ theme: "light", icon: "sun" }, { theme: "dark", icon: "moon" }, { theme: "system", icon: "screen" }];

/** Mod+K: a conversation or an action, found by typing. On a phone a page. `dialog` stands beside what opens it, and `ask` opens it. */
export function usePalette(props: Props) {
  const [open, setOpen] = useState(false), popup = useRef<HTMLDivElement>(null), left = useRef(false);
  // What had the focus before it opened. A dialog that it opens goes back there too.
  const [opener, setOpener] = useState<Element | null>(null), [round, setRound] = useState(0);
  const ask = ({ currentTarget }: From) => {
    if (!popup.current?.contains(currentTarget)) setOpener(currentTarget); // it can still be on its way out
    setRound((n) => n + 1);
    setOpen(true);
  };
  const run = ({ run, leaves = false }: Action) => { left.current = leaves; setOpen(false); run(); };
  const again = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !pressed(event, KEYS.palette)) return;
    event.preventDefault();
    setOpen(false);
  });
  useEffect(() => {
    if (!open) return;
    const press = (event: KeyboardEvent) => again(event);
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [open]);
  const dialog = (
    <Base.Root open={open} onOpenChange={(opens) => { if (!opens) { left.current = false; setOpen(false); } }}>
      <Base.Portal>
        <Base.Backdrop className={cn(scrim, "z-50 max-sm:hidden")} />
        <Base.Popup
          ref={popup}
          render={alone}
          data-slot="palette"
          initialFocus={() => popup.current?.querySelector("input") ?? true}
          finalFocus={() => left.current ? false : opener?.isConnected ? (opener as HTMLElement) : null}
          className="fixed inset-x-0 top-[12vh] z-50 mx-auto flex max-h-[76vh] w-140 flex-col rounded-xl border bg-popover p-2 text-sm shadow-lg outline-none transition-[opacity,translate] duration-(--base) data-ending-style:opacity-0 data-ending-style:duration-(--fast) data-starting-style:-translate-y-1 data-starting-style:opacity-0 max-sm:inset-0 max-sm:max-h-none max-sm:w-auto max-sm:rounded-none max-sm:border-0 max-sm:bg-background max-sm:pt-[max(8px,env(safe-area-inset-top))] max-sm:pb-[env(safe-area-inset-bottom)] max-sm:shadow-none"
        >
          <Base.Title className="sr-only">Jump to or search</Base.Title>
          <Inside key={round} {...props} opener={opener} onRun={run} />
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
  return { ask, dialog };
}

/** Another one each time it opens, so it starts empty. */
function Inside({ boot, opener, recent, signOut, onRun }: Props & { opener: Element | null; onRun: (action: Action) => void }) {
  const [text, setText] = useState(""), wanted = text.trim(), { pathname } = useLocation(), navigate = useNavigate(), qc = useQueryClient();
  const theme = useTheme(), finder = useFinder(), commands = use(CommandsContext), { data: all = [] } = useQuery(channelList);
  const from = { currentTarget: opener ?? document.body };

  // The page that is open already keeps the focus where it was.
  const go = (to: string) => ({ leaves: to !== pathname, run: () => void navigate(to, { state: { from: pathname } }) });
  const toChannel = (channel: Channel): Action => {
    const [first] = othersIn(channel, boot);
    return { id: `c${channel.id}`, label: nameOf(channel, boot), ...(channel.kind === "dm" ? { user: first } : { icon: channelIcon(channel) }), ...go(`/c/${channel.id}`) };
  };
  const opens = (what: keyof Commands) => ({ leaves: true, run: () => commands[what](from) });
  const actions: Action[] = [
    { id: "message", label: "New message", icon: "comment", keys: "Mod+Shift+K", ...opens("newMessage") },
    { id: "channel", label: "New channel", icon: "plus", ...opens("newChannel") },
    { id: "browse", label: "Browse channels", icon: "hash", ...go("/channels") },
    { id: "invite", label: "Invite people", icon: "plus", ...opens("invite") },
    { id: "people", label: "People", icon: "users", ...go("/settings/people") },
    { id: "notifications", label: "Notifications", icon: "bell", ...go("/settings/notifications") },
    { id: "settings", label: "Settings", icon: "settings", ...go("/settings") },
    { id: "shortcuts", label: "Keyboard shortcuts", icon: "info", keys: "Mod+/", ...opens("shortcuts") },
    ...THEMES.filter((one) => one.theme !== theme).map(({ theme, icon }): Action => ({ id: theme, label: `Use the ${theme} theme`, icon, run: () => setTheme(theme) })),
    { id: "out", label: "Sign out", icon: "leave", leaves: true, run: signOut },
  ];

  const mine = conversations(boot), groups: CommandGroup[] = [];
  if (!wanted) {
    const fresh = mine.filter((channel) => isNew(channel, boot));
    // Those you were in, and then those where somebody wrote last.
    const place = ({ id }: Channel) => { const at = recent.indexOf(id); return at < 0 ? recent.length : at; };
    const known = mine.filter((channel) => !fresh.includes(channel) && pathname.split("/")[2] !== String(channel.id))
      .sort((a, b) => place(a) - place(b) || (b.last_message_at ?? 0) - (a.last_message_at ?? 0));
    groups.push({ label: "Unread", items: fresh.map(toChannel) }, { label: "Recent", items: known.slice(0, RECENT).map(toChannel) }, { label: "Actions", items: actions });
  } else {
    const name = wanted.replace(/^#/, ""), others = all.filter(({ id, archived_at }) => archived_at === null && !mine.some((channel) => channel.id === id));
    // Somebody you can write to is there once, as a person.
    const isPerson = (channel: Channel) => {
      const [first, ...more] = channel.kind === "dm" ? othersIn(channel, boot) : [];
      return first?.deactivated_at === null && more.length === 0;
    };
    const places = [...mine.filter((channel) => !isPerson(channel)), ...others]
      .map((channel) => ({ item: toChannel(channel), best: fit(channel.kind === "dm" ? othersIn(channel, boot).map(({ name }) => name) : [nameOf(channel, boot)], name, finder) }));
    const people = choices(boot.users).map(({ id, name, note = "", user }) => {
      const item: Action = { id: `u${id}`, label: name, note, user, leaves: true, run: () => void openDm(qc, navigate, [id]) };
      return { item, best: fit([name, note, note.slice(1)], wanted, finder) };
    });
    const found = [...places, ...people].flatMap(({ item, best }) => (best === undefined ? [] : [{ item, best }])).sort((a, b) => a.best - b.best || a.item.label.localeCompare(b.item.label));
    groups.push({ label: "Channels and people", items: found.map(({ item }) => item) });
    groups.push({ label: "Actions", items: actions.filter(({ label }) => fit([label], wanted, finder) !== undefined) });
    const search: Action = { id: "search", label: `Search messages for “${wanted}”`, icon: "search", keys: "Mod+F", ...go(`/search?q=${encodeURIComponent(wanted)}`) };
    groups.push({ items: [search] });
  }
  return (
    <CommandList label="Channels, people and actions" groups={groups.filter(({ items }) => items.length > 0)} value={text} match={wanted.replace(/^#/, "")} onValueChange={setText} onPick={(command) => onRun(command as Action)}>
      <div className="flex shrink-0 items-center gap-1">
        <Base.Close render={<IconButton icon="chevron-left" label="Back" className="-ml-1 sm:hidden" />} />
        <div className="min-w-0 flex-1"><CommandInput label="Jump to or search" placeholder="Jump to or search" /></div>
      </div>
    </CommandList>
  );
}
