import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { call, type Output, type Schema, words } from "@/api/client";
import { useServer } from "@/app/server";
import { Button } from "@/components/ui/button";
import { Field, Form } from "@/components/ui/field";
import { FormNotice } from "@/components/ui/form-notice";
import { ListRow, ListSkeleton } from "@/components/ui/list-row";
import { PasswordInput } from "@/components/ui/password-input";
import { Tag } from "@/components/ui/tag";
import { toast } from "@/components/ui/toast";
import { Content } from "./Content";
import { Failed } from "./Failed";
import { RowActions } from "./RowActions";
import { useSend } from "./useSend";
import { device, lastUsed } from "./words";

/** No event tells of a sign-in: the list is read again when it is opened. */
const SESSIONS = ["auth.sessions"];

/** `/settings/sessions` */
export function Sessions() {
  return (
    <Content>
      <Password />
      <section className="mt-8 border-t pt-6">
        <h2 className="mb-2 text-sm font-semibold">Where you are signed in</h2>
        <List />
      </section>
    </Content>
  );
}

function Password() {
  const qc = useQueryClient(), { minPassword } = useServer(), { send, sending, wrong, failure } = useSend("current", "new");
  const [current, setCurrent] = useState(""), [next, setNext] = useState("");
  const change = async () => {
    await send(async () => {
      await call("auth.change_password", { current, new: next });
      setCurrent("");
      setNext("");
      toast("Your password is changed.");
      void qc.invalidateQueries({ queryKey: SESSIONS }); // the others have ended
    }, { current: !current && "Enter a password.", new: [...next].length < (minPassword ?? 1) && `Use at least ${minPassword ?? 1} characters.` });
    return false; // it can be sent again
  };
  return (
    <Form onSubmit={change} className="flex max-w-100 flex-col gap-4">
      {failure && <FormNotice kind="error">{failure}</FormNotice>}
      <Field label="Current password" error={wrong.current}>
        <PasswordInput autoFocus what="current password" autoComplete="current-password" value={current} onValueChange={setCurrent} />
      </Field>
      <Field label="New password" hint={minPassword && `At least ${minPassword} characters.`} error={wrong.new}>
        <PasswordInput what="new password" autoComplete="new-password" value={next} onValueChange={setNext} />
      </Field>
      <Button type="submit" variant="primary" loading={sending} className="self-start">Change password</Button>
    </Form>
  );
}

function List() {
  const qc = useQueryClient();
  const { data, error, refetch } = useQuery({ queryKey: SESSIONS, queryFn: ({ signal }) => call("auth.sessions", {}, signal) });
  if (!data) return error ? <Failed what="this list" again={refetch} /> : <ListSkeleton rows={3} className="-mx-2" />;

  const end = async ({ id }: Schema<"Session">) => {
    try {
      await call("auth.revoke_session", { session_id: id });
      document.querySelector("main")?.focus(); // the button goes with its row
      qc.setQueryData<Output<"auth.sessions">>(SESSIONS, (list) => list && { ...list, items: list.items.filter((one) => one.id !== id) });
    } catch (error) {
      toast(words(error), { kind: "error" });
    }
  };
  return (
    <ul aria-label="Where you are signed in" className="-mx-2">
      {data.items.map((session) => {
        const { id, current, user_agent, last_used_at } = session, name = device(user_agent);
        return (
          <ListRow
            key={id}
            title={name}
            tags={current && <Tag>This device</Tag>}
            text={current ? "Active now" : lastUsed(last_used_at)}
            // Here one signs out with one's own menu.
            actions={!current && <RowActions about={name} shown={[{ label: "Sign out", icon: "leave", run: () => void end(session) }]} />}
          />
        );
      })}
    </ul>
  );
}
