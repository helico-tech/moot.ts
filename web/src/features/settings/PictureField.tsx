import { type ChangeEvent, useRef } from "react";
import type { Schema } from "@/api/client";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { type Picture, squared, upload } from "./picture";

/** What a form will do with the picture: another one, `null` for none, nothing. */
export type NewPicture = Picture | null | undefined;

/** The picture of a person or a bot as a form will leave it, and the buttons that change it. It is sent with the form. */
export function PictureField({ user, picture, onChange }: { user: Schema<"User">; picture: NewPicture; onChange: (picture: NewPicture) => void }) {
  const file = useRef<HTMLInputElement>(null), url = picture === undefined ? user.avatar_url : picture?.url ?? null;
  const choose = async ({ currentTarget }: ChangeEvent<HTMLInputElement>) => {
    const [chosen] = currentTarget.files ?? [];
    currentTarget.value = ""; // so that the same one can be chosen again
    if (!chosen) return;
    try { onChange(await squared(chosen)); } catch { toast("That picture can’t be opened. Try another one.", { kind: "error" }); }
  };
  return (
    <div role="group" aria-label="Picture" className="flex items-center gap-4 max-sm:flex-col max-sm:items-start max-sm:gap-3">
      <Avatar user={{ ...user, avatar_url: url }} size={72} />
      <div className="flex flex-wrap gap-2">
        <input ref={file} type="file" accept="image/*" hidden aria-hidden="true" onChange={(event) => void choose(event)} />
        <Button onClick={() => file.current?.click()}>Change picture</Button>
        {url && <Button variant="ghost" onClick={(event) => { (event.currentTarget.previousElementSibling as HTMLElement).focus(); onChange(user.avatar_url ? null : undefined); }}>Remove</Button>}
      </div>
    </div>
  );
}

/** What `user.update` is told of it, once it is sent. */
export const pictureInput = async (picture: NewPicture) => picture ? { avatar: await upload(picture) } : picture === null ? { remove_avatar: true } : {};
