import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { call, type Output, type Schema } from "@/api/client";
import { Button } from "@/components/ui/button";
import { CopyField } from "@/components/ui/copy-field";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { FormNotice } from "@/components/ui/form-notice";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { RowActions } from "./RowActions";
import type { useAsk } from "./useAsk";
import { useSend } from "./useSend";
import { lastUsed } from "./words";

type Bot = Schema<"User">;
const tokensOf = (bot?: Bot) => ["token.list", bot?.id ?? "me"];

/** Your access tokens, or a bot's. No event tells of them: they are read again when the page is opened. */
export const useTokens = (bot?: Bot) =>
  useQuery({ queryKey: tokensOf(bot), queryFn: ({ signal }) => call("token.list", bot ? { user: bot.id } : {}, signal) });

/** In a dialog, in the place of the form that made it: what is shown this once. The first thing to copy has the focus. */
export function Once({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector("button")?.focus(), []); // the button that made it is gone
  return <div ref={box} className="flex flex-col gap-4">{children}</div>;
}

const Labelled = ({ text, label, value }: { text: string; label: string; value: string }) => (
  <div className="flex flex-col gap-1"><p className="text-xs text-muted-foreground">{text}</p><CopyField label={label} value={value} /></div>
);

/** A new token, and how to use it. */
export const TokenShown = ({ secret }: { secret: string }) => (
  <Once>
    <CopyField label="Access token" value={secret} />
    <p>Copy it now. You won’t see it again.</p>
    <Labelled text="For the CLI, run this, then paste the token:" label="Command" value={`moot login ${location.origin} --token`} />
    <Labelled text="For an agent, the MCP address:" label="MCP address" value={`${location.origin}/mcp`} />
  </Once>
);

/** The dialog that makes one: `dialog` stands on the page, and `start` opens it. */
export function useNewToken() {
  const qc = useQueryClient(), { send, sending, wrong, failure, reset } = useSend("name");
  const [open, setOpen] = useState(false), [bot, setBot] = useState<Bot>(), [name, setName] = useState(""), [made, setMade] = useState<Output<"token.create">>();
  const opener = useRef<Element>(null);
  const start = (from: Element, bot?: Bot) => {
    opener.current = from;
    setBot(bot);
    setName("");
    setMade(undefined);
    reset();
    setOpen(true);
  };
  const create = async () => {
    await send(async () => {
      setMade(await call("token.create", { name, ...(bot && { user: bot.id }) }));
      void qc.invalidateQueries({ queryKey: tokensOf(bot) });
    }, { name: !name.trim() && "Enter a name." });
    return false; // it can be sent again
  };
  const dialog = (
    <Dialog
      title={bot ? `New token for ${bot.name}` : "New token"}
      open={open}
      onOpenChange={setOpen}
      onSubmit={create}
      once={made !== undefined}
      // The page had no list before the first one, and its button was another one.
      back={() => (opener.current?.isConnected ? opener.current : made ? document.querySelector("main") : null)}
      buttons={made ? <DialogClose>Done</DialogClose> : <><DialogClose /><Button type="submit" variant="primary" loading={sending}>Create token</Button></>}
    >
      {failure && <FormNotice kind="error">{failure}</FormNotice>}
      {made ? <TokenShown secret={made.secret} /> : (
        <Field label="Name" hint="Where you will use it, such as “laptop”." error={wrong.name}>
          <Input autoComplete="off" value={name} onValueChange={setName} />
        </Field>
      )}
    </Dialog>
  );
  return { start, dialog };
}

type RowsProps = { tokens: Schema<"Token">[]; bot?: Bot; ask: ReturnType<typeof useAsk>["ask"]; lined?: boolean };

/** The tokens that still work. */
export function TokenRows({ tokens, bot, ask, lined }: RowsProps) {
  const qc = useQueryClient();
  const revoke = async (token_id: number) => {
    await call("token.revoke", { token_id });
    qc.setQueryData<Output<"token.list">>(tokensOf(bot), (list) => list && { ...list, items: list.items.filter(({ id }) => id !== token_id) });
  };
  return (
    <ul aria-label={bot ? `Tokens of ${bot.name}` : "Access tokens"} className="-mx-2">
      {tokens.map(({ id, name, last_used_at }) => {
        const run = (from: Element) => ask(from, { title: `Revoke “${name}”?`, text: "Anything using it stops working at once.", button: "Revoke", run: () => revoke(id) });
        return <ListRow key={id} title={name} text={lastUsed(last_used_at)} lined={lined} actions={<RowActions about={name} shown={[{ label: "Revoke", icon: "trash", danger: true, run }]} />} />;
      })}
    </ul>
  );
}
