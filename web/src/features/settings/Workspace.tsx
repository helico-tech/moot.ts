import { useState } from "react";
import { call } from "@/api/client";
import { useBoot } from "@/app/boot";
import { Button } from "@/components/ui/button";
import { Field, Form } from "@/components/ui/field";
import { FormNotice } from "@/components/ui/form-notice";
import { Input } from "@/components/ui/input";
import { OutLink } from "@/components/ui/out-link";
import { toast } from "@/components/ui/toast";
import { Content } from "./Content";
import { useSend } from "./useSend";

const DOCS = "https://github.com/helico-tech/moot#readme";

/** `/settings/workspace`, for admins. */
export function Workspace() {
  const { workspace: { name }, version } = useBoot(), { send, sending, wrong, failure } = useSend("name");
  const [typed, setTyped] = useState<string>();
  // What stands there is the name again: it changes along when somebody else changes that.
  if (typed === name) setTyped(undefined);
  const text = typed ?? name;

  const save = async () => {
    await send(async () => {
      // The new name comes to every page as an event, to this one too.
      const { name: saved } = await call("workspace.update", { name: text });
      setTyped((now) => (now === text ? saved : now)); // else somebody typed on meanwhile
      toast("Saved.");
    }, { name: !text.trim() && "Enter a name." });
    return false; // it can be sent again
  };

  return (
    <Content>
      <Form onSubmit={save} className="flex max-w-100 flex-col gap-4">
        {failure && <FormNotice kind="error">{failure}</FormNotice>}
        <Field label="Name" error={wrong.name}>
          <Input autoFocus autoComplete="organization" value={text} onValueChange={setTyped} />
        </Field>
        <Button type="submit" variant="primary" loading={sending} className="self-start">Save changes</Button>
      </Form>
      <div className="mt-8 flex flex-wrap items-center gap-x-4 border-t pt-4 text-sm max-sm:pt-2">
        <p className="text-muted-foreground">moot {version}</p>
        <OutLink href={DOCS}>Documentation</OutLink>
      </div>
    </Content>
  );
}
