import { late, Pane } from "@/app/Pane";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { usedEmoji } from "@/lib/emoji";
import { Picked } from "./picked";

const EmojiGrid = late(() => import("./EmojiGrid"));

/** Every emoji, for a `Popover` or a `Sheet` without padding, which closes when one is picked. The emoji come when it is first shown. */
export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  return (
    <div data-slot="emoji-picker" className="flex h-89 w-79.5 flex-col overflow-hidden max-sm:h-[60dvh] max-sm:w-auto">
      <Picked value={(emoji) => { usedEmoji(emoji); onPick(emoji); }}><Pane as="h2" loading={<Waiting />}><EmojiGrid /></Pane></Picked>
    </div>
  );
}

const Waiting = () => (
  <Loading className="flex flex-col gap-3 p-4">
    <Skeleton shape="block" className="h-8 max-sm:h-11" />
    <Skeleton className="mt-1 w-24" />
    {[0, 1, 2, 3, 4].map((row) => <Skeleton key={row} shape="block" className="h-7" />)}
  </Loading>
);
