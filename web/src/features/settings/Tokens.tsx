import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Content } from "./Content";
import { Failed } from "./Failed";
import { InvitesSkeleton } from "./InvitesSkeleton";
import { TokenRows, useNewToken, useTokens } from "./NewToken";
import { useAsk } from "./useAsk";

const ABOUT = "A token lets the CLI, a script or an agent act as you.";

/** `/settings/tokens` */
export function Tokens() {
  const { data, error, refetch } = useTokens(), { start, dialog } = useNewToken(), { ask, dialog: asks } = useAsk();
  if (!data) return error ? <Failed what="your tokens" again={refetch} /> : <InvitesSkeleton />;
  const make = <Button variant="primary" icon="plus" onClick={(event) => start(event.currentTarget)}>New token</Button>;
  return (
    <>
      {data.items.length === 0 ? <EmptyState icon="key" title="No tokens yet" text={ABOUT} action={make} /> : (
        <Content>
          {make}
          <p className="mt-4 mb-2 text-sm text-muted-foreground">{ABOUT}</p>
          <TokenRows tokens={data.items} ask={ask} />
        </Content>
      )}
      {dialog}
      {asks}
    </>
  );
}
