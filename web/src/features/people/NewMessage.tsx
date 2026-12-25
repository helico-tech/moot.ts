import { useQueryClient } from "@tanstack/react-query";
import { type MouseEvent, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { Boot } from "@/api/events";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { choices } from "@/lib/people";
import { openDm } from "./openDm";

/** What the list says when somebody types a name that nobody has. */
export const nobody = (typed: string) => (typed.trim() ? `Nobody matches “${typed.trim()}”` : "Nobody else is here.");

/** The dialog that starts a direct message: `dialog` stands beside what opens it, and `ask` opens it. */
export function useNewMessage(boot: Boot) {
  const qc = useQueryClient(), navigate = useNavigate(), [open, setOpen] = useState(false), [picked, setPicked] = useState<number[]>([]);
  const [wrong, setWrong] = useState<string>(), [sending, setSending] = useState(false);
  const opener = useRef<Element>(null), left = useRef(false);

  const ask = ({ currentTarget }: Pick<MouseEvent, "currentTarget">) => {
    opener.current = currentTarget;
    left.current = false;
    setPicked([]);
    setWrong(undefined);
    setOpen(true);
  };
  const send = async () => {
    if (picked.length === 0) { setWrong("Pick at least one person."); return false; }
    setWrong(undefined);
    setSending(true);
    left.current = await openDm(qc, navigate, picked);
    if (left.current) setOpen(false);
    setSending(false);
    return left.current;
  };
  const dialog = (
    <Dialog
      title="New message"
      open={open}
      onOpenChange={setOpen}
      onSubmit={send}
      back={() => left.current ? false : opener.current?.isConnected ? opener.current : null}
      buttons={<><DialogClose /><Button type="submit" variant="primary" loading={sending}>Open</Button></>}
    >
      <Field label="People" error={wrong}>
        <Combobox many options={choices(boot.users)} placeholder="Name or handle" empty={nobody} value={picked} onValueChange={(next) => { setPicked(next); setWrong(undefined); }} />
      </Field>
    </Dialog>
  );
  return { ask, dialog };
}
