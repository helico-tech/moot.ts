import { useQueryClient } from "@tanstack/react-query";
import { call, type Schema, words } from "@/api/client";
import { BOOT, type Boot } from "@/api/events";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuRadio } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import type { Channel } from "@/features/conversation/channels";
import { levelOf } from "@/features/sidebar/rows";

type Level = Schema<"Notify">;
const LEVELS: { value: Level; label: string }[] = [{ value: "all", label: "Every message" }, { value: "mentions", label: "Mentions" }, { value: "none", label: "Nothing" }];

/** The bell in the header of a conversation that you are in. */
export function NotifyMenu({ channel, boot }: { channel: Channel; boot: Boot }) {
  const qc = useQueryClient(), level = levelOf(channel, boot);
  if (!channel.me) return null;
  const put = (notify: Level | null) => qc.setQueryData<Boot>(BOOT, (boot) => boot && {
    ...boot, channels: boot.channels.map((one) => (one.id === channel.id && one.me ? { ...one, me: { ...one.me, notify } } : one)),
  });
  // Shown at once, and taken back when the server says no.
  const choose = async (next: Level) => {
    const before = channel.me?.notify ?? null;
    put(next);
    try {
      await call("channel.set_notify", { channel: channel.id, notify: next });
    } catch (error) {
      put(before);
      toast(words(error), { kind: "error" });
    }
  };
  return (
    <Menu align="end" trigger={<IconButton icon={level === "none" ? "bell-off" : "bell"} label="Notifications" className="data-popup-open:bg-accent" />}>
      <MenuRadio label="Notify me about" options={LEVELS} value={level} onValueChange={(next) => void choose(next)} />
    </Menu>
  );
}
