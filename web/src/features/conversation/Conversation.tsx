import { useQueryClient } from "@tanstack/react-query";
import { type MouseEvent, type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { Navigate, useLocation, useMatch, useNavigate, useOutlet, useParams } from "react-router";
import { type Boot, removedFrom } from "@/api/events";
import { forgetMessages } from "@/api/messages";
import { isAdmin, useBoot } from "@/app/boot";
import { useAddPeople, useChannelForm, useInvite } from "@/app/dialogs";
import { Page, useLeave } from "@/app/Page";
import { BEHIND } from "@/app/RightPane";
import { Avatar } from "@/components/ui/avatar";
import { Button, type ButtonProps } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { Tag } from "@/components/ui/tag";
import { toast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { ChannelMenu } from "@/features/channels/ChannelMenu";
import { NotifyMenu } from "@/features/channels/NotifyMenu";
import { Composer } from "@/features/composer/Composer";
import { dotOf, nameOf, othersIn, titleOf } from "@/lib/people";
import { useNarrow, usePhone } from "@/lib/phone";
import { bringBack, type Channel as Of, channelIcon, join, people as peopleOf, setLast, useChannel } from "./channels";
import { ConversationSkeleton } from "./ConversationSkeleton";
import { articleOf, boxIn } from "./editing";
import { CantLoad, Messages } from "./Messages";

const BACK = { label: "Back to your conversations", to: "/" };

/** `/c/<channel>`: the id, or the name, which gives way to the id. What the address has after that is in the right pane. */
export function Conversation() {
  const boot = useBoot(), { channel: at } = useParams(), { pathname, search } = useLocation();
  const { channel, ...list } = useChannel(at), mine = channel?.me ? channel.id : undefined;
  useEffect(() => { if (mine !== undefined) setLast(mine); }, [mine]);

  // The one that was open and mine a moment ago.
  const [was, setWas] = useState<{ at: string | undefined; id: number; title: string }>();
  if (channel && mine !== undefined && (was?.at !== at || was?.id !== mine)) setWas({ at, id: mine, title: titleOf(channel, boot) });
  if (was && was.at === at && mine === undefined && (removedFrom.has(was.id) || !channel)) return <Closed was={was} />;

  if (!channel) return <Missing key={at} {...list} />;
  if (String(channel.id) !== at) return <Navigate to={{ pathname: pathname.replace(/^\/c\/[^/]+/, `/c/${channel.id}`), search }} replace />;
  return <Channel key={channel.id} channel={channel} boot={boot} />;
}

/** It was open, and one is not in it any more: somebody took one out, and says so, or one left it somewhere else. */
function Closed({ was: { id, title } }: { was: { id: number; title: string } }) {
  const qc = useQueryClient(), boot = useBoot(), navigate = useNavigate(), told = useRef(false);
  useEffect(() => {
    if (told.current) return;
    told.current = true;
    if (removedFrom.delete(id)) toast(`You’re no longer in ${title}.`);
    if (!boot.channels.some((channel) => channel.id === id)) forgetMessages(qc, id);
    void navigate("/", { replace: true });
  }, [id, title, navigate, qc, boot]);
  return <Page><ConversationSkeleton /></Page>;
}

function Channel({ channel, boot }: { channel: Of; boot: Boot }) {
  const { id, me, archived_at } = channel, title = titleOf(channel, boot), to = `/c/${id}`, dm = channel.kind === "dm", others = dm ? othersIn(channel, boot) : [];
  const { ask: invite, dialog } = useInvite(), { ask: edit, dialog: editor } = useChannelForm(channel), { ask: add, dialog: adder } = useAddPeople(channel, boot);
  const navigate = useNavigate(), phone = usePhone(), narrow = useNarrow(), { pathname, state } = useLocation(), pane = useOutlet(boot), open = pane !== null, close = useLeave(to);
  const thread = useMatch("/c/:channel/t/:message")?.params.message;

  // What opened the pane has the focus again when it closes: the message, or where one writes when that is not there any more, or the button.
  const opener = useRef<HTMLButtonElement>(null), from = Number(thread ?? state?.message), was = useRef({ open, from });
  useEffect(() => {
    const { open: wasOpen, from: message } = was.current;
    if (wasOpen && !open) (Number.isNaN(message) ? opener.current : articleOf(message) ?? boxIn(opener.current?.closest("main")))?.focus({ preventScroll: true });
    was.current = { open, from };
  }, [open, from]);

  // Who it is about: of a direct message with one person that one, of all others the people in it.
  const one = dm && others.length === 1 ? others[0]! : undefined, there = one ? `${to}/u/${one.id}` : `${to}/people`, isThere = pathname === there;
  const toPeople = { ref: opener, "aria-expanded": isThere, onClick: () => isThere ? close() : void navigate(there, { state: { from: to }, replace: open }) };
  const menus = <><NotifyMenu channel={channel} boot={boot} /><ChannelMenu channel={channel} boot={boot} onEdit={edit} onInvite={invite} /></>;
  const gone = dm && others.length > 0 && others.every(({ id, deactivated_at }) => deactivated_at !== null && id !== boot.me.user.id);
  return (
    <div className="relative flex min-h-0 flex-1">
      <Page fill title={title} back={BACK} className={open ? BEHIND : undefined} header={<Header channel={channel} boot={boot} phone={phone} toPeople={toPeople}>{menus}</Header>}>
        <Messages
          channel={channel}
          boot={boot}
          top={dm ? <DirectTop channel={channel} boot={boot} /> : <Top channel={channel} boot={boot} onEdit={edit} onInvite={invite} onAdd={add} />}
          thread={thread === undefined ? undefined : Number(thread)}
          pane={open}
          covered={open && narrow}
        />
        {!me || archived_at !== null ? <Bar channel={channel} boot={boot} />
          : gone ? <Note><p className="min-w-0 wrap-anywhere">{`${nameOf(channel, boot)} can’t read messages any more.`}</p></Note>
          : <Composer channel={channel} boot={boot} />}
      </Page>
      {pane}
      {dialog}
      {editor}
      {adder}
    </div>
  );
}

type HeaderProps = {
  channel: Of;
  boot: Boot;
  phone: boolean;
  /** The button that opens who is in it. */
  toPeople: Pick<ButtonProps, "aria-expanded" | "onClick"> & { ref: Ref<HTMLButtonElement> };
  children: ReactNode;
};

function Header({ channel, boot, phone, toPeople, children }: HeaderProps) {
  const { topic, member_count, kind } = channel, name = nameOf(channel, boot), people = peopleOf(channel);
  const others = othersIn(channel, boot), one = kind === "dm" && others.length === 1 ? others[0]! : undefined;
  const mark = one ? <Avatar user={one} size={28} presence={dotOf(one, boot)} />
    : kind === "dm" ? <Avatar user={others[0]!} size={28} /> : <Icon name={channelIcon(channel)} className="text-muted-foreground max-sm:size-5" />;
  const tag = one?.deactivated_at != null ? <Tag>Deactivated</Tag> : one?.kind === "bot" ? <Tag>Bot</Tag> : null;
  if (phone) {
    // All of it is the way to the people.
    return (
      <div className="-mr-3 flex min-w-0 flex-1 items-center justify-between">
        <h1 aria-label={name} className="flex min-w-0">
          <Button variant="ghost" className="min-w-0 shrink justify-start gap-2 text-title font-semibold max-sm:pr-2 max-sm:pl-0" {...toPeople}>
            {mark}
            {/* Apart from what one sees: as the end of it a screen reader would say "general , 11 people". */}
            <span className="sr-only">{`${name}, ${one ? "open profile" : people}`}</span>
            <span aria-hidden="true" className="truncate">{name}</span>
            {tag}
          </Button>
        </h1>
        <div className="flex shrink-0">{children}</div>
      </div>
    );
  }
  const text = one ? one.status : topic;
  return (
    <div className="-mr-2 flex min-w-0 flex-1 items-center gap-2">
      {mark}
      <h1 title={name} aria-label={name} className={one ? "flex min-w-0" : "truncate text-title"}>
        {one ? <Button variant="ghost" aria-label={`${name}, open profile`} className="-ml-1 min-w-0 shrink px-1 text-title font-semibold" {...toPeople}><span className="truncate">{name}</span></Button> : name}
      </h1>
      {tag}
      {text && <p dir="auto" title={text} className="ml-1 min-w-12 flex-1 truncate text-xs text-muted-foreground">{text}</p>}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {!one && (
          <Tooltip text="People">
            <Button variant="ghost" icon="users" aria-label={people} className="px-2 text-muted-foreground tabular-nums aria-expanded:bg-accent" {...toPeople}>{member_count}</Button>
          </Tooltip>
        )}
        {children}
      </div>
    </div>
  );
}

type TopProps = { channel: Of; boot: Boot; onEdit: (event: MouseEvent) => void; onInvite: (event: MouseEvent) => void; onAdd: (event: MouseEvent) => void };

/** Above the first message: what the channel is, and what one can do with it. */
function Top({ channel, boot, onEdit, onInvite, onAdd }: TopProps) {
  const { id, name, topic, me, archived_at } = channel, title = useId();
  return (
    // A group: its buttons are also in the sidebar and in the pane.
    <div role="group" aria-labelledby={title} className="px-(--gutter) pt-4 pb-2">
      <span className="grid size-12 place-items-center rounded-full bg-accent text-muted-foreground"><Icon name={channelIcon(channel)} size={24} /></span>
      <h2 id={title} className="mt-3 text-hero wrap-anywhere">#{name}</h2>
      <p className="mt-1 max-w-170 text-base wrap-anywhere">This is the start of #{name}.</p>
      {topic && <p className="mt-1 max-w-170 text-sm wrap-anywhere text-muted-foreground">{topic}</p>}
      {me && archived_at === null && (
        <div className="mt-4 flex gap-2">
          {id === boot.workspace.general_id ? <Button variant="primary" onClick={onInvite}>Invite people</Button> : <Button onClick={onAdd}>Add people</Button>}
          <Button onClick={onEdit}>Edit channel</Button>
        </div>
      )}
    </div>
  );
}

/** Above the first message to somebody: who it is, and who can read it. */
function DirectTop({ channel, boot }: { channel: Of; boot: Boot }) {
  const others = othersIn(channel, boot), name = nameOf(channel, boot), title = useId(), alone = others.every(({ id }) => id === boot.me.user.id);
  const readers = others.some(({ kind }) => kind === "bot") ? "Admins can read what a bot can read." : others.length > 1 ? "Only the people here can read them." : "Only you two can read them.";
  return (
    <div role="group" aria-labelledby={title} className="px-(--gutter) pt-4 pb-2">
      <span className="flex gap-1">{others.slice(0, 3).map((user) => <Avatar key={user.id} user={user} size={48} />)}</span>
      <h2 id={title} dir="auto" className="mt-3 text-hero wrap-anywhere">{name}</h2>
      <p className="mt-1 max-w-170 text-base wrap-anywhere">
        {alone ? "This is the start of your notes to yourself. Only you can read them." : `This is the start of your messages with ${name}. ${readers}`}
      </p>
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <div className="mx-(--gutter) mb-4 flex min-h-13 items-center justify-between gap-4 rounded-lg border bg-card py-2 pr-2 pl-4 text-sm">{children}</div>
);

/** In place of the composer, where one cannot write: why, and what to do about it. */
function Bar({ channel, boot }: { channel: Of; boot: Boot }) {
  const qc = useQueryClient(), [sending, setSending] = useState(false), { id, name, archived_at } = channel;
  const press = (run: () => Promise<unknown>) => async (event: MouseEvent) => {
    event.currentTarget.closest("main")?.focus(); // the button goes, and the focus would go with it
    setSending(true);
    await run();
    setSending(false);
  };
  return (
    <Note>
      <p className="min-w-0 text-balance wrap-anywhere">{archived_at === null ? `You’re looking at #${name}.` : "This channel is archived. Nobody can write here."}</p>
      {archived_at === null ? <Button variant="primary" onClick={press(() => join(qc, channel))}>Join channel</Button>
        : isAdmin(boot) && <Button loading={sending} onClick={press(() => bringBack(qc, id))}>Bring it back</Button>}
    </Note>
  );
}

/** An address without a channel, until the list is there or for good. The list is read again with each change: what was found missing stays so meanwhile. */
function Missing({ loading, failed, again }: { loading: boolean; failed: boolean; again: () => void }) {
  const [sure, setSure] = useState(false), none = sure || !(loading || failed);
  if (none && !sure) setSure(true);
  return none ? <Nothing /> : loading ? <Page><ConversationSkeleton /></Page> : <Page><CantLoad as="h1" again={again} /></Page>;
}

/** One text for what does not exist and for what is not yours: nobody learns which it is. */
function Nothing() {
  const navigate = useNavigate(), title = "There’s nothing here for you";
  return (
    <Page title={title}>
      <EmptyState as="h1" icon="comment" title={title} text="This conversation doesn’t exist, or you’re not in it." action={<Button onClick={() => navigate("/")}>Go to your messages</Button>} />
    </Page>
  );
}
