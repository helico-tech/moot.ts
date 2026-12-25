import { useQueryClient } from "@tanstack/react-query";
import { type MouseEvent, useState } from "react";
import { useNavigate } from "react-router";
import { call, words } from "@/api/client";
import { BOOT, type Boot, putChannel, putPlace } from "@/api/events";
import { forgetMessages } from "@/api/messages";
import { isAdmin } from "@/app/boot";
import { useAddPeople } from "@/app/dialogs";
import { useLeave } from "@/app/Page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuItem, MenuLine, MenuTitle } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { bringBack, type Channel, join, people } from "@/features/conversation/channels";
import { copy } from "@/lib/copy";
import { titleOf } from "@/lib/people";
import { usePhone } from "@/lib/phone";

type Props = { channel: Channel; boot: Boot; onEdit: (event: MouseEvent) => void; onInvite: (event: MouseEvent) => void };

const sorry = (error: unknown) => toast(words(error), { kind: "error" });

/** The ⋯ in the header of a conversation. */
export function ChannelMenu({ channel, boot, onEdit, onInvite }: Props) {
  const { id, name, topic, me, archived_at, kind } = channel, to = `/c/${id}`, open = archived_at === null, direct = kind === "dm";
  const qc = useQueryClient(), navigate = useNavigate(), phone = usePhone(), away = useLeave("/"), [asks, setAsks] = useState<"archive" | "leave">();
  const { ask: add, dialog } = useAddPeople(channel, boot);
  const general = id === boot.workspace.general_id, admin = isAdmin(boot);

  const copyLink = async () => {
    if (await copy(location.origin + to)) toast("Link copied.");
    else sorry(undefined);
  };
  /** Says whether it went well. */
  const leave = async () => {
    try { await call("channel.leave", { channel: id }); } catch (error) { sorry(error); return false; }
    away();
    if (kind === "private") {
      // Nobody may still read it here. Its event does the same, and may come first.
      qc.setQueryData<Boot>(BOOT, (boot) => boot && { ...boot, channels: boot.channels.filter((one) => one.id !== id) });
      forgetMessages(qc, id);
      toast(`You left #${name}.`);
      return true;
    }
    const left = { ...channel, member_count: channel.member_count - 1, me: null };
    putChannel(qc, left);
    const undo = async () => {
      if (!(await join(qc, left)) || !me?.notify) return;
      // Who comes in starts with the level of everywhere, and this one had its own.
      try { putPlace(qc, await call("channel.set_notify", { channel: id, notify: me.notify })); } catch (error) { sorry(error); }
    };
    toast(`You left #${name}.`, { action: { label: "Undo", run: () => void undo() } });
    return true;
  };
  const archive = async () => {
    try { putChannel(qc, await call("channel.archive", { channel: id })); return true; } catch (error) { sorry(error); return false; }
  };

  const last = general || direct ? [] : [
    me && <MenuItem key="leave" icon="leave" onClick={() => { if (kind === "private") setAsks("leave"); else void leave(); }}>Leave channel</MenuItem>,
    open && (admin || channel.created_by === boot.me.user.id) && <MenuItem key="archive" icon="archive" onClick={() => setAsks("archive")}>Archive channel</MenuItem>,
    !open && admin && <MenuItem key="back" icon="archive" onClick={() => void bringBack(qc, id)}>Bring it back</MenuItem>,
  ].filter(Boolean);
  return (
    <>
      <Menu align="end" trigger={<IconButton icon="more" label="More" className="data-popup-open:bg-accent" />}>
        {phone && (
          <>
            <MenuTitle title={titleOf(channel, boot)} text={topic} />
            {(!direct || channel.member_count > 2) && <MenuItem icon="users" onClick={() => navigate(`${to}/people`, { state: { from: to } })}>{people(channel)}</MenuItem>}
          </>
        )}
        {general && <MenuItem icon="plus" onClick={onInvite}>Invite people</MenuItem>}
        {!general && !direct && me && open && <MenuItem icon="plus" onClick={add}>Add people</MenuItem>}
        {!direct && me && open && <MenuItem icon="edit" onClick={onEdit}>Edit channel</MenuItem>}
        <MenuItem icon="link" onClick={() => void copyLink()}>Copy link</MenuItem>
        {last.length > 0 && <MenuLine />}
        {last}
      </Menu>
      <Sure title={`Archive #${name}?`} text="Nobody can write in it any more. Everyone can still read and search it." yes="Archive" run={archive} open={asks === "archive"} onClose={() => setAsks(undefined)} />
      <Sure danger title={`Leave #${name}?`} text="You can come back only when someone adds you." yes="Leave" run={leave} open={asks === "leave"} onClose={() => setAsks(undefined)} />
      {!direct && dialog}
    </>
  );
}

type SureProps = { title: string; text: string; yes: string; danger?: boolean; run: () => Promise<boolean>; open: boolean; onClose: () => void };

function Sure({ title, text, yes, danger = false, run, open, onClose }: SureProps) {
  const [sending, setSending] = useState(false);
  const go = async () => {
    setSending(true);
    if (await run()) onClose();
    setSending(false);
  };
  return (
    <Dialog
      kind="confirm"
      title={title}
      text={text}
      open={open}
      onOpenChange={onClose}
      buttons={<><DialogClose /><Button variant={danger ? "danger" : "primary"} loading={sending} onClick={() => void go()}>{yes}</Button></>}
    />
  );
}
