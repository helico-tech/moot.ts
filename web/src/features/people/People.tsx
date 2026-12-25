import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { call, type Schema, words } from "@/api/client";
import { MEMBERS } from "@/api/events";
import { isAdmin, useBoot } from "@/app/boot";
import { RightPane } from "@/app/RightPane";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { SearchInput } from "@/components/ui/input";
import { ListRow, ListSkeleton } from "@/components/ui/list-row";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Tag } from "@/components/ui/tag";
import { toast } from "@/components/ui/toast";
import { type Channel, useChannel } from "@/features/conversation/channels";
import { useInvite } from "@/features/invites/InvitePeople";
import { useFinder } from "@/lib/find";
import { dotOf, titleOf } from "@/lib/people";
import { useAddPeople } from "./AddPeople";
import { useMembers } from "./members";

/** Up to this many one sees at a glance, without a field to look for somebody. */
const FEW = 10;

/** `/c/<channel>/people`: who is in it. */
export function People() {
  const { channel } = useChannel(useParams().channel), boot = useBoot();
  if (!channel) return null; // `Conversation` has said so
  return <RightPane title="People" of={titleOf(channel, boot)} to={`/c/${channel.id}`}><List channel={channel} /></RightPane>;
}

function List({ channel }: { channel: Channel }) {
  const boot = useBoot(), { users, workspace, me } = boot, { contains } = useFinder(), [typed, setTyped] = useState("");
  const { invite, dialog } = useInvite(), { ask: add, dialog: adder } = useAddPeople(channel, boot);
  const { data, error, refetch } = useMembers(channel.id), [removing, setRemoving] = useState<Schema<"User">>();

  const wanted = typed.trim(), general = channel.id === workspace.general_id;
  // Everyone is in `#general`: there one asks somebody new.
  const first = general ? { title: "Invite people", onClick: invite } : channel.kind !== "dm" && channel.me && channel.archived_at === null && { title: "Add people", onClick: add };
  const removes = channel.kind !== "dm" && !general && (isAdmin(boot) || channel.created_by === me.user.id);
  const inside = new Set(data?.items.map(({ user_id }) => user_id));
  const here = (user: Schema<"User">) => Number(dotOf(user, boot) === "active");
  const people = users.filter(({ id }) => inside.has(id)).sort((a, b) => here(b) - here(a) || a.name.localeCompare(b.name));
  const found = people.filter(({ name, handle }) => contains(name, wanted) || contains(`@${handle}`, wanted));
  return (
    <>
      {(channel.member_count > FEW || typed) && (
        <div className="px-(--gutter) pt-3 pb-1">
          <SearchInput aria-label="Find someone" placeholder="Find someone" value={typed} onValueChange={setTyped} />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 max-sm:px-1">
        {first && (
          <ul>
            <ListRow
              start={<span className="grid size-9 place-items-center rounded-full border text-muted-foreground"><Icon name="plus" className="max-sm:size-5" /></span>}
              className="h-14"
              {...first}
            />
          </ul>
        )}
        {error && !data ? (
          <EmptyState
            inline
            icon="warning"
            title="Can’t load these people"
            text="Check your connection and try again."
            action={<Button onClick={(event) => { event.currentTarget.closest("aside")?.focus(); void refetch(); }}>Try again</Button>}
          />
        ) : !data ? <ListSkeleton rows={channel.member_count} start="face" /> : found.length > 0 ? (
          <ul aria-label="People">
            {found.map((user) => (
              <ListRow
                key={user.id}
                start={<Face user={user} />}
                title={user.name}
                tags={user.kind === "bot" && <Tag>Bot</Tag>}
                text={`@${user.handle}`}
                to={`/c/${channel.id}/u/${user.id}`}
                lined={!!first}
                actions={removes && user.id !== me.user.id && <More user={user} onRemove={() => setRemoving(user)} channel={channel} />}
              />
            ))}
          </ul>
        ) : wanted && <EmptyState inline icon="search" title={`Nobody matches “${wanted}”`} />}
      </div>
      <Remove channel={channel} user={removing} onClose={() => setRemoving(undefined)} />
      {dialog}
      {adder}
    </>
  );
}

function Face({ user }: { user: Schema<"User"> }) {
  const presence = dotOf(user, useBoot());
  return <><Avatar user={user} presence={presence} />{presence && <span className="sr-only">{presence === "active" ? "Active" : "Away"}</span>}</>;
}

/** Takes somebody out of a channel. Says whether it did. */
function useRemove(channel: number) {
  const qc = useQueryClient();
  return async (user: number) => {
    try {
      await call("channel.remove_member", { channel, user });
      await qc.invalidateQueries({ queryKey: [...MEMBERS, channel] });
      return true;
    } catch (error) {
      toast(words(error), { kind: "error" });
      return false;
    }
  };
}

function More({ user, channel, onRemove }: { user: Schema<"User">; channel: Channel; onRemove: () => void }) {
  const remove = useRemove(channel.id);
  // Only the row under the mouse or with the focus shows it. A finger has no hover: there it always shows.
  const quiet = "sm:pointer-fine:opacity-0 sm:in-[li:hover]:opacity-100 sm:focus-within:opacity-100 sm:has-data-popup-open:opacity-100";
  return (
    <span className={quiet}>
      <Menu align="end" trigger={<IconButton icon="more" label={`More for ${user.name}`} className="data-popup-open:bg-accent" />}>
        <MenuItem icon="leave" onClick={() => { if (channel.kind === "private") onRemove(); else void remove(user.id); }}>Remove from channel</MenuItem>
      </Menu>
    </span>
  );
}

/** Asks first: nobody finds the way back into a private channel alone. */
function Remove({ channel, user, onClose }: { channel: Channel; user: Schema<"User"> | undefined; onClose: () => void }) {
  const remove = useRemove(channel.id), [sending, setSending] = useState(false), [shown, setShown] = useState(user);
  if (user && user !== shown) setShown(user); // the name stays while the dialog goes away
  const go = async () => {
    if (!user) return;
    setSending(true);
    if (await remove(user.id)) onClose();
    setSending(false);
  };
  return (
    <Dialog
      kind="confirm"
      title={`Remove ${shown?.name ?? ""} from #${channel.name}?`}
      text="They can come back only when someone adds them."
      open={user !== undefined}
      onOpenChange={onClose}
      buttons={<><DialogClose /><Button variant="danger" loading={sending} onClick={() => void go()}>Remove</Button></>}
    />
  );
}
