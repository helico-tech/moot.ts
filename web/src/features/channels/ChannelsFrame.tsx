import { use } from "react";
import { Button } from "@/components/ui/button";
import { ListSkeleton } from "@/components/ui/list-row";
import { Skeleton } from "@/components/ui/skeleton";
import { CommandsContext } from "@/features/palette/context";
import { Content } from "@/features/settings/Content";

/* What of the page of all channels is there before the rest of it has loaded. */

export function NewChannel({ primary = true }: { primary?: boolean }) {
  const { newChannel } = use(CommandsContext);
  return <Button variant={primary ? "primary" : "secondary"} icon="plus" onClick={newChannel}>New channel</Button>;
}

export const ChannelsSkeleton = () => <Content><ListSkeleton rows={4} start="icon" className="-mx-2"><Skeleton shape="block" className="mx-2 mb-3 h-8 max-sm:mb-14 max-sm:h-11" /></ListSkeleton></Content>;
