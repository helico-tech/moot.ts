import { useQueryClient } from "@tanstack/react-query";
import { type MouseEvent, useRef, useState } from "react";
import { call, words } from "@/api/client";
import { type Boot, MEMBERS } from "@/api/events";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { FormNotice } from "@/components/ui/form-notice";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import type { Channel } from "@/features/conversation/channels";
import { useInvite } from "@/features/invites/InvitePeople";
import { choices } from "@/lib/people";
import { useMembers } from "./members";
import { nobody } from "./NewMessage";

/** The field comes later than the dialog, which has given the focus away by then. */
const arrive = (field: HTMLElement | null) => field?.querySelector("input")?.focus();

/** The dialog that puts people in a channel: `dialog` stands beside what opens it, and `ask` opens it. */
export function useAddPeople(channel: Channel, { users }: Boot) {
  const { id, name, kind } = channel, qc = useQueryClient(), { invite, dialog: inviteDialog } = useInvite();
  const [open, setOpen] = useState(false), [picked, setPicked] = useState<number[]>([]);
  const [wrong, setWrong] = useState<string>(), [failure, setFailure] = useState<string>(), [sending, setSending] = useState(false);
  const { data, error, refetch } = useMembers(id, open), opener = useRef<Element>(null);

  const ask = ({ currentTarget }: Pick<MouseEvent, "currentTarget">) => {
    opener.current = currentTarget;
    setPicked([]);
    setWrong(undefined);
    setFailure(undefined);
    setOpen(true);
  };
  const add = async () => {
    if (picked.length === 0) { setWrong("Pick at least one person."); return false; }
    setFailure(undefined);
    setSending(true);
    let left = picked;
    try {
      for (const user of picked) {
        await call("channel.add_member", { channel: id, user });
        left = left.filter((one) => one !== user);
      }
      setOpen(false);
    } catch (error) {
      setPicked(left); // who is in it by now is not asked for again
      setFailure(words(error));
    }
    void qc.invalidateQueries({ queryKey: [...MEMBERS, id] });
    setSending(false);
    return left.length === 0;
  };

  const inside = new Set(data?.items.map(({ user_id }) => user_id)), others = choices(users.filter((user) => !inside.has(user.id)));
  const everyone = data !== undefined && others.length === 0 && !sending;
  const bot = picked.some((one) => users.find((user) => user.id === one)?.kind === "bot");
  const back = () => (opener.current?.isConnected ? opener.current : null);
  const toInvite = () => { setOpen(false); invite({ currentTarget: opener.current ?? document.body }); };
  const dialog = (
    <>
      <Dialog
        title={`Add people to #${name}`}
        open={open}
        onOpenChange={setOpen}
        onSubmit={everyone ? undefined : add}
        back={back}
        buttons={everyone ? <><DialogClose /><Button variant="primary" onClick={toInvite}>Invite people</Button></>
          : <><DialogClose /><Button type="submit" variant="primary" loading={sending} disabled={!data}>Add</Button></>}
      >
        {failure && <FormNotice kind="error">{failure}</FormNotice>}
        {error && !data ? (
          <div className="flex flex-col items-start gap-3">
            <FormNotice kind="error">Can’t load these people. Check your connection and try again.</FormNotice>
            <Button onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : !data ? <Loading className="grid gap-2 py-1"><Skeleton className="w-16" /><Skeleton shape="block" className="h-8 max-sm:h-11" /></Loading>
          : everyone ? <p>Everyone is already in #{name}.</p> : (
            <div ref={arrive}>
              <Field label="People" error={wrong}>
                <Combobox many options={others} placeholder="Name or handle" empty={nobody} value={picked} onValueChange={(next) => { setPicked(next); setWrong(undefined); }} />
              </Field>
            </div>
          )}
        {kind === "private" && bot && <FormNotice kind="warn">Admins can read what a bot can read.</FormNotice>}
      </Dialog>
      {inviteDialog}
    </>
  );
  return { ask, dialog };
}
