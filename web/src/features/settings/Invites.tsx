import { useQuery, useQueryClient } from "@tanstack/react-query";
import { call, type Output, type Schema } from "@/api/client";
import { useBoot } from "@/app/boot";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ListRow } from "@/components/ui/list-row";
import { INVITES, useInvite } from "@/features/invites/InvitePeople";
import { until } from "@/lib/format";
import { Content } from "./Content";
import { Failed } from "./Failed";
import { InvitesSkeleton } from "./InvitesSkeleton";
import { RowActions } from "./RowActions";
import { useAsk } from "./useAsk";

/** `/settings/invites`: the links that still let somebody in. Yours, and for an admin everyone's. */
export function Invites() {
  const { me, users } = useBoot(), qc = useQueryClient(), { ask: invite, dialog } = useInvite(), { ask, dialog: asks } = useAsk();
  const { data, error, refetch } = useQuery({ queryKey: INVITES, queryFn: ({ signal }) => call("invite.list", {}, signal) });
  if (!data) return error ? <Failed what="the invites" again={refetch} /> : <InvitesSkeleton />;

  const by = ({ created_by }: Schema<"Invite">) => created_by === me.user.id ? "you" : users.find(({ id }) => id === created_by)?.name ?? "the server";
  const revoke = async (invite_id: number) => {
    await call("invite.revoke", { invite_id });
    qc.setQueryData<Output<"invite.list">>(INVITES, (list) => list && { ...list, items: list.items.filter(({ id }) => id !== invite_id) });
  };
  const start = <Button variant="primary" icon="plus" onClick={invite}>New invite</Button>;
  return (
    <>
      {data.items.length === 0 ? <EmptyState icon="link" title="No open invites" text="Create a link and send it to someone." action={start} /> : (
        <Content>
          {start}
          <ul aria-label="Open invites" className="-mx-2 mt-4">
            {data.items.map((one) => {
              const made = `Made by ${by(one)}`, used = `${one.uses} of ${one.max_uses} used`, ends = until(one.expires_at);
              const run = (from: Element) => ask(from, {
                title: "Revoke this invite?", text: `${made}, ${used}, ends ${ends}. Nobody can join with it any more.`, button: "Revoke", run: () => revoke(one.id),
              });
              return (
                <ListRow
                  key={one.id}
                  title={made}
                  text={`${used} · Ends ${ends}`}
                  actions={<RowActions about="this invite" shown={[{ label: "Revoke", icon: "trash", danger: true, run }]} />}
                />
              );
            })}
          </ul>
        </Content>
      )}
      {dialog}
      {asks}
    </>
  );
}
