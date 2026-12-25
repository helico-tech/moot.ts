import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation } from "react-router";
import { call } from "@/api/client";
import { useBoot } from "@/app/boot";
import { setTheme, useTheme } from "@/app/theme";
import { Button } from "@/components/ui/button";
import { Field, Form } from "@/components/ui/field";
import { FormNotice } from "@/components/ui/form-notice";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toast";
import { putUser } from "./cache";
import { Content } from "./Content";
import { type NewPicture, PictureField, pictureInput } from "./PictureField";
import { useSend } from "./useSend";
import { useStay } from "./useStay";

const THEMES = [{ value: "system", label: "System", icon: "screen" }, { value: "light", label: "Light", icon: "sun" }, { value: "dark", label: "Dark", icon: "moon" }] as const;

type Typed = { name?: string; handle?: string; status?: string };

/** `/settings/profile`: how the others see you, and what holds for this browser alone. `#status` starts in that field. */
export function Profile() {
  const { me: { user } } = useBoot(), qc = useQueryClient(), theme = useTheme(), atStatus = useLocation().hash === "#status";
  const { send, sending, wrong, failure } = useSend("name", "handle", "status");
  // Only what was typed: the rest changes along when it is changed elsewhere.
  const [typed, setTyped] = useState<Typed>({}), [picture, setPicture] = useState<NewPicture>();
  const { name, handle, status } = { ...user, ...typed }, shown = handle.replace("@", "").toLowerCase();
  const changed = picture !== undefined || name !== user.name || handle !== user.handle || status !== user.status;
  const leaving = useStay(changed);
  const type = (change: Typed) => setTyped((before) => ({ ...before, ...change }));

  const save = async () => {
    await send(async () => {
      const { user: saved, notify } = await call("user.update", { name, handle, status, ...(await pictureInput(picture)) });
      putUser(qc, saved, notify);
      // What somebody typed on meanwhile stays.
      setTyped((now) => ({
        ...(now.name !== undefined && now.name !== name && { name: now.name }),
        ...(now.handle !== undefined && now.handle !== handle && { handle: now.handle }),
        ...(now.status !== undefined && now.status !== status && { status: now.status }),
      }));
      setPicture((now) => (now === picture ? undefined : now));
      toast("Saved.");
    }, { name: !name.trim() && "Enter a name.", handle: !handle.trim() && "Enter a handle." });
    return false; // it can be sent again
  };

  return (
    <Content>
      <Form onSubmit={save} className="flex max-w-100 flex-col gap-4">
        {failure && <FormNotice kind="error">{failure}</FormNotice>}
        <PictureField user={{ ...user, name: name.trim() || user.name }} picture={picture} onChange={setPicture} />
        <Field label="Name" error={wrong.name}>
          <Input autoFocus={!atStatus} autoComplete="name" value={name} onValueChange={(name) => type({ name })} />
        </Field>
        <Field label="Handle" hint={shown ? `People use it to mention you: @${shown}` : "People use it to mention you."} error={wrong.handle}>
          <Input prefix="@" autoComplete="username" autoCapitalize="none" spellCheck={false} value={handle} onValueChange={(handle) => type({ handle })} />
        </Field>
        <Field label="Status" error={wrong.status}>
          <Input autoFocus={atStatus} autoComplete="off" value={status} onValueChange={(status) => type({ status })} />
        </Field>
        <Button type="submit" variant="primary" loading={sending} className="self-start">Save changes</Button>
      </Form>
      <section className="mt-8 border-t pt-6">
        <h2 className="mb-4 text-sm font-semibold">On this device</h2>
        <Field label="Theme">
          <Segmented options={[...THEMES]} value={theme} onValueChange={setTheme} />
        </Field>
      </section>
      {leaving}
    </Content>
  );
}
