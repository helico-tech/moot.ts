import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { call, type Output, type Schema } from "@/api/client";
import { useBoot } from "@/app/boot";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { CopyField } from "@/components/ui/copy-field";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { FormNotice } from "@/components/ui/form-notice";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { channelIcon, listed, useChannels } from "@/features/conversation/channels";
import { Content } from "./Content";
import { Failed } from "./Failed";
import { InvitesSkeleton } from "./InvitesSkeleton";
import { Once } from "./NewToken";
import { RowActions } from "./RowActions";
import { useAsk } from "./useAsk";
import { useSend } from "./useSend";
import { curl, stoppedBy, WEBHOOKS } from "./hooks";

type Webhook = Schema<"Webhook">;
type Kind = Webhook["kind"];

/** `/settings/webhooks`, for admins. */
export function Webhooks() {
  const { users, me } = useBoot(), qc = useQueryClient(), { channels } = useChannels(), { start, dialog } = useNewWebhook(), { ask, dialog: asks } = useAsk();
  const { data, error, refetch } = useQuery({ queryKey: WEBHOOKS, queryFn: ({ signal }) => call("webhook.list", {}, signal) });
  if (!data) return error ? <Failed what="the webhooks" again={refetch} /> : <InvitesSkeleton />;

  const remove = async (webhook_id: number) => {
    await call("webhook.delete", { webhook_id });
    qc.setQueryData<Output<"webhook.list">>(WEBHOOKS, (list) => list && { ...list, items: list.items.filter(({ id }) => id !== webhook_id) });
  };
  const make = (kind: Kind) => <Button size="sm" onClick={(event) => start(event.currentTarget, kind)}>{`New ${kind} webhook`}</Button>;
  const row = (webhook: Webhook) => {
    const { id, kind, name, url, channel_id, created_by } = webhook, incoming = kind === "incoming", stopped = stoppedBy(webhook, users);
    const channel = channels.find((one) => one.id === channel_id), maker = created_by === me.user.id ? "you" : users.find((user) => user.id === created_by)?.name;
    const run = (from: Element) => ask(from, {
      title: `Delete “${name}”?`, text: incoming ? "Its address stops working at once." : `Events are no longer sent to ${url}.`, button: "Delete", run: () => remove(id),
    });
    return (
      <ListRow
        key={id}
        title={incoming ? name : url ?? name}
        text={!incoming ? `Made by ${maker}` : channel ? `Posts in #${channel.name}` : "Posts in a private channel"}
        problem={stopped && `Stopped, because ${stopped.name} is no longer an admin. Make a new one.`}
        actions={<RowActions about={name} shown={[{ label: "Delete", icon: "trash", danger: true, run }]} />}
      />
    );
  };
  const group = (title: string, kind: Kind) => {
    const all = data.items.filter((one) => one.kind === kind);
    return (
      <section className="not-first:mt-8">
        <div className="mb-2 flex min-h-7 flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">{title}</h2>{make(kind)}</div>
        {all.length > 0 ? <ul aria-label={title} className="-mx-2">{all.map(row)}</ul> : <p className="text-sm text-muted-foreground">None yet</p>}
      </section>
    );
  };
  return (
    <>
      {data.items.length === 0 ? (
        <EmptyState
          icon="webhook"
          title="No webhooks yet"
          text="Let another tool post into a channel, or send moot’s events to an address."
          action={<div className="flex flex-wrap justify-center gap-2">{make("incoming")}{make("outgoing")}</div>}
        />
      ) : <Content>{group("Incoming", "incoming")}{group("Outgoing", "outgoing")}</Content>}
      {dialog}
      {asks}
    </>
  );
}

/** The dialog that makes one, and then shows once what the other side needs. */
function useNewWebhook() {
  const boot = useBoot(), qc = useQueryClient(), { send, sending, wrong, failure, reset } = useSend("name", "channel", "url");
  const [open, setOpen] = useState(false), [kind, setKind] = useState<Kind>("incoming"), [made, setMade] = useState<Output<"webhook.create">>();
  const [name, setName] = useState(""), [channel, setChannel] = useState<number | null>(null), [url, setUrl] = useState("");
  const opener = useRef<Element>(null), incoming = kind === "incoming";

  const start = (from: Element, kind: Kind) => {
    opener.current = from;
    setKind(kind);
    setMade(undefined);
    setName("");
    setChannel(null);
    setUrl("");
    reset();
    setOpen(true);
  };
  const create = async () => {
    const missing = incoming ? { name: !name.trim() && "Enter a name.", channel: channel === null && "Pick a channel." } : { url: !url.trim() && "Enter an address." };
    await send(async () => {
      setMade(await call("webhook.create", incoming ? { kind, name, ...(channel !== null && { channel }) } : { kind, url: url.trim() }));
      void qc.invalidateQueries({ queryKey: WEBHOOKS });
    }, missing);
    return false; // it can be sent again
  };

  let body: ReactNode;
  if (made) body = (
    <Once>
      {made.url && <CopyField label="Address" value={made.url} block />}
      {made.secret && <CopyField label="Signing secret" value={made.secret} />}
      <p>Copy it now. You won’t see it again.</p>
      {made.url ? (
        <div className="flex flex-col gap-1"><p className="text-xs text-muted-foreground">Try it on a command line:</p><CopyField label="Command" value={curl(made.url)} block /></div>
      ) : <p className="text-muted-foreground">With it the other side checks that an event came from moot.</p>}
    </Once>
  );
  else if (incoming) body = (
    <>
      <Field label="Name" error={wrong.name}><Input autoComplete="off" value={name} onValueChange={setName} /></Field>
      <Field label="Channel" hint="Where its messages go." error={wrong.channel}>
        <Combobox
          options={listed(boot).map((one) => ({ id: one.id, name: one.name ?? "", icon: channelIcon(one) }))}
          placeholder="Channel name"
          empty={(typed) => `No channel matches “${typed}”`}
          value={channel}
          onValueChange={setChannel}
        />
      </Field>
    </>
  );
  else body = (
    <Field label="Address" hint="It gets everything that happens in public channels." error={wrong.url}>
      <Input type="url" inputMode="url" autoComplete="off" value={url} onValueChange={setUrl} />
    </Field>
  );

  const dialog = (
    <Dialog
      title={`New ${kind} webhook`}
      open={open}
      onOpenChange={setOpen}
      onSubmit={create}
      once={made !== undefined}
      back={() => (opener.current?.isConnected ? opener.current : made ? document.querySelector("main") : null)}
      buttons={made ? <DialogClose>Done</DialogClose> : <><DialogClose /><Button type="submit" variant="primary" loading={sending}>Create webhook</Button></>}
    >
      {failure && <FormNotice kind="error">{failure}</FormNotice>}
      {body}
    </Dialog>
  );
  return { start, dialog };
}
