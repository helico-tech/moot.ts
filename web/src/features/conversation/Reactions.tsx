import { useState } from "react";
import type { Message } from "@/api/messages";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Popover } from "@/components/ui/popover";
import { Sheet } from "@/components/ui/sheet";
import { Tooltip } from "@/components/ui/tooltip";
import { EmojiPicker } from "@/features/emoji/EmojiPicker";
import { names } from "@/lib/format";
import { usePhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { useReact } from "./Actions";
import { useLongPress } from "./press";
import { userOf, type Where } from "./where";

const MOST = 20;

type Props = { message: Message; where: Where; tab: 0 | -1 };

/** What people said of a message without a message. A press adds yours, or takes it away. */
export function Reactions({ message, where, tab }: Props) {
  const react = useReact(where), [picking, setPicking] = useState(false), { name } = userOf(where, message.user_id);
  return (
    <div role="group" data-slot="message-reactions" aria-label="Reactions" className="mt-1 flex flex-wrap gap-1 max-sm:gap-y-3 max-sm:py-1.5">
      {message.reactions.map((one) => <Chip key={one.emoji} {...one} where={where} tab={tab} onPress={() => void react(message, one.emoji)} />)}
      {where.open && message.reactions.length < MOST && (
        <Popover
          label="Emoji"
          align="start"
          open={picking}
          onOpenChange={setPicking}
          className="p-0"
          trigger={
            <IconButton
              data-slot="reaction"
              icon="smile"
              variant="outline"
              size="sm"
              label={`Add a reaction to ${name}’s message`}
              tabIndex={tab}
              className="relative aspect-auto h-6 rounded-full px-1.5 after:absolute after:-top-1.5 after:-bottom-[7px] after:inset-x-0 max-sm:h-8 max-sm:min-w-11"
            />
          }
        >
          <EmojiPicker onPick={(emoji) => { setPicking(false); void react(message, emoji, true); }} />
        </Popover>
      )}
    </div>
  );
}

type ChipProps = { emoji: string; user_ids: number[]; where: Where; tab: 0 | -1; onPress: () => void };

function Chip({ emoji, user_ids, where, tab, onPress }: ChipProps) {
  const mine = user_ids.includes(where.me), phone = usePhone(), [asked, setAsked] = useState(false), press = useLongPress(() => setAsked(true), phone);
  const who = user_ids.filter((id) => id !== where.me).map((id) => userOf(where, id).name);
  const chip = (
    <Button
      data-slot="reaction"
      variant="secondary"
      size="sm"
      aria-pressed={mine}
      aria-label={`${emoji} ${user_ids.length}${mine ? ", you reacted" : ""}`}
      disabled={!where.open}
      tabIndex={tab}
      onClick={onPress}
      {...press}
      className={cn(
        "relative h-6 gap-1 rounded-full border-border px-2 text-xs tabular-nums after:absolute after:-top-1.5 after:-bottom-[7px] after:inset-x-0 aria-disabled:opacity-100! max-sm:h-8 max-sm:min-w-11 max-sm:px-2.5 max-sm:text-sm",
        mine && "border-brand bg-brand-soft text-link hover:bg-brand-soft",
      )}
    >
      <span className="text-sm">{emoji}</span>
      {user_ids.length}
    </Button>
  );
  if (!phone) return <Tooltip text={`${names([...who, ...(mine ? ["you"] : [])])} reacted with ${emoji}`}>{chip}</Tooltip>;
  return (
    <>
      {chip}
      <Sheet label={`Who reacted with ${emoji}`} open={asked} onOpenChange={setAsked}>
        <p className="mb-2 text-title">{emoji} {user_ids.length}</p>
        <ul className="pb-4">{[...who, ...(mine ? ["You"] : [])].map((name, i) => <li key={i} className="flex h-11 items-center">{name}</li>)}</ul>
      </Sheet>
    </>
  );
}
