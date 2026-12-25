import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { call, type Schema } from "@/api/client";
import { useBoot } from "@/app/boot";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { FormNotice } from "@/components/ui/form-notice";
import { Input } from "@/components/ui/input";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { handleFrom } from "@/lib/handle";
import { putUser } from "./cache";
import { Content } from "./Content";
import { Failed } from "./Failed";
import { InvitesSkeleton } from "./InvitesSkeleton";
import { TokenRows, TokenShown, useNewToken, useTokens } from "./NewToken";
import { type NewPicture, PictureField, pictureInput } from "./PictureField";
import { type Action, RowActions } from "./RowActions";
import { useAsk } from "./useAsk";
import { useSend } from "./useSend";
import { WEBHOOKS } from "./hooks";

type Bot = Schema<"User">;

/** `/settings/bots`, for admins: the accounts of programs, and their tokens. */
export function Bots() {
  const { users } = useBoot(), qc = useQueryClient(), form = useBotForm(), token = useNewToken(), { ask, dialog: asks } = useAsk();
  // The bot of an incoming webhook is one too, and has no tokens.
  const { data: webhooks, error, refetch } = useQuery({ queryKey: WEBHOOKS, queryFn: ({ signal }) => call("webhook.list", {}, signal) });
  if (!webhooks) return error ? <Failed what="the bots" again={refetch} /> : <InvitesSkeleton />;

  const bots = users.filter(({ kind, deactivated_at }) => kind === "bot" && deactivated_at === null).sort((a, b) => a.name.localeCompare(b.name));
  const make = <Button variant="primary" icon="plus" onClick={(event) => form.start(event.currentTarget)}>New bot</Button>;
  const deactivate = (from: Element, bot: Bot) => ask(from, {
    title: `Deactivate ${bot.name}?`, text: "Its tokens stop working at once. Its messages stay.", button: "Deactivate",
    run: async () => putUser(qc, await call("user.deactivate", { user: bot.id })),
  });
  return (
    <>
      {bots.length === 0 ? <EmptyState icon="bot" title="No bots yet" text="A bot is an account for a program. It posts with a token." action={make} /> : (
        <Content>
          {make}
          <ul aria-label="Bots" className="mt-4 flex flex-col gap-4">
            {bots.map((bot) => {
              const hook = webhooks.items.some(({ user_id }) => user_id === bot.id);
              const behind: Action[] = [
                { label: "Edit", icon: "edit", run: (from) => form.start(from, bot) },
                ...(hook ? [] : [{ label: "Deactivate", icon: "close", danger: true, run: (from) => deactivate(from, bot) } satisfies Action]),
              ];
              return (
                <li key={bot.id} aria-label={bot.name} className="rounded-xl border px-4 pt-3 pb-2">
                  <div className="flex items-center gap-3 pb-2">
                    <Avatar user={bot} />
                    <div className="min-w-0 flex-1">
                      <p title={bot.name} className="truncate text-sm font-medium">{bot.name}</p>
                      <p className="truncate text-xs text-muted-foreground">@{bot.handle}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <RowActions about={bot.name} shown={hook ? [] : [{ label: "New token", icon: "plus", run: (from) => token.start(from, bot) }]} behind={behind} />
                    </div>
                  </div>
                  {hook ? <p className="border-t py-3 text-sm text-muted-foreground">It posts for an incoming webhook.</p> : <BotTokens bot={bot} ask={ask} />}
                </li>
              );
            })}
          </ul>
        </Content>
      )}
      {form.dialog}
      {token.dialog}
      {asks}
    </>
  );
}

function BotTokens({ bot, ask }: { bot: Bot; ask: ReturnType<typeof useAsk>["ask"] }) {
  const { data, error, refetch } = useTokens(bot);
  if (error && !data) return <Failed what="its tokens" again={refetch} />;
  if (!data) return <Loading className="flex h-14 items-center border-t"><Skeleton className="w-32" /></Loading>;
  if (data.items.length === 0) return <p className="border-t py-3 text-sm text-muted-foreground">No tokens yet</p>;
  return <TokenRows tokens={data.items} bot={bot} ask={ask} lined />;
}

/** The dialog of a bot: a new one, which then shows its first token, or one that is there. */
function useBotForm() {
  const qc = useQueryClient(), { send, sending, wrong, failure, reset } = useSend("name", "handle");
  const [open, setOpen] = useState(false), [bot, setBot] = useState<Bot>(), [made, setMade] = useState<{ secret?: string }>();
  const [name, setName] = useState(""), [typed, setTyped] = useState<string>(), [picture, setPicture] = useState<NewPicture>();
  const opener = useRef<Element>(null), handle = typed ?? bot?.handle ?? handleFrom(name);

  const start = (from: Element, bot?: Bot) => {
    opener.current = from;
    setBot(bot);
    setMade(undefined);
    setName(bot?.name ?? "");
    setTyped(undefined);
    setPicture(undefined);
    reset();
    setOpen(true);
  };
  const create = async () => {
    const user = await call("user.create_bot", { name, handle });
    putUser(qc, user);
    // The bot is there now, whatever comes of its token.
    setMade(await call("token.create", { name: "First token", user: user.id }).catch(() => ({})));
    void qc.invalidateQueries({ queryKey: ["token.list", user.id] });
  };
  const save = async (bot: Bot) => {
    putUser(qc, (await call("user.update", { user: bot.id, name, handle, ...(await pictureInput(picture)) })).user);
    setOpen(false);
  };
  const submit = async () => {
    await send(() => (bot ? save(bot) : create()), { name: !name.trim() && "Enter a name.", handle: !handle.trim() && "Enter a handle." });
    return false; // it can be sent again, for the next one
  };
  const dialog = (
    <Dialog
      title={bot ? "Edit bot" : "New bot"}
      open={open}
      onOpenChange={setOpen}
      onSubmit={submit}
      once={made !== undefined}
      back={() => (opener.current?.isConnected ? opener.current : made ? document.querySelector("main") : null)}
      buttons={made ? <DialogClose>Done</DialogClose> : <><DialogClose /><Button type="submit" variant="primary" loading={sending}>{bot ? "Save" : "Create bot"}</Button></>}
    >
      {failure && <FormNotice kind="error">{failure}</FormNotice>}
      {made?.secret ? <TokenShown secret={made.secret} /> : made ? <FormNotice kind="warn">The bot is made, but it has no token yet. Make one with “New token”.</FormNotice> : (
        <>
          {bot && <PictureField user={bot} picture={picture} onChange={setPicture} />}
          <Field label="Name" error={wrong.name}><Input autoComplete="off" value={name} onValueChange={setName} /></Field>
          <Field label="Handle" error={wrong.handle}><Input prefix="@" autoComplete="off" autoCapitalize="none" spellCheck={false} value={handle} onValueChange={setTyped} /></Field>
        </>
      )}
    </Dialog>
  );
  return { start, dialog };
}
