import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { call, words } from "@/api/client";
import { type Message, putMessage } from "@/api/messages";
import { useBoot } from "@/app/boot";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { Box, type BoxHandle } from "@/features/composer/Box";
import { clean, counter, lengthOf } from "@/features/composer/text";
import { cn } from "@/lib/utils";
import { stopEditing } from "./editing";

/** The text of a message, while its author changes it. Without any text left it asks to delete the message. */
export function EditBox({ message, onDelete }: { message: Message; onDelete: () => void }) {
  const qc = useQueryClient(), boot = useBoot(), channel = boot.channels.find(({ id }) => id === message.channel_id), [text, setText] = useState(message.text), [saving, setSaving] = useState(false);
  const box = useRef<BoxHandle>(null), most = boot.max_message, length = lengthOf(clean(text)), says = counter(length, most), long = length > most;
  useEffect(() => box.current?.focus(true), []);

  const save = async () => {
    const next = clean(text);
    if (saving || long) return;
    if (next === "" && message.files.length === 0) return onDelete();
    if (next === message.text) return stopEditing();
    setSaving(true);
    try {
      putMessage(qc, await call("message.edit", { message_id: message.id, text: next }));
      stopEditing();
    } catch (error) {
      toast(words(error), { kind: "error" });
      setSaving(false);
    }
  };
  if (!channel) return null; // it was taken away from me meanwhile
  return (
    <div role="group" aria-label="Edit message" className="mt-0.5 mb-1 grid gap-2">
      <div className="relative rounded-lg border border-input bg-card">
        <Box
          ref={box}
          label="Message"
          className="rounded-lg px-3 py-2 focus-visible:focus-ring"
          value={text}
          onValueChange={setText}
          channel={channel}
          boot={boot}
          readOnly={saving}
          onEnter={() => void save()}
          onEscape={() => { stopEditing(); return true; }}
        />
      </div>
      <div className="flex items-center justify-end gap-2">
        {says && <span className={cn("mr-auto text-xs", long ? "text-destructive" : "text-faint")}>{says}</span>}
        <Button size="sm" onClick={stopEditing}>Cancel</Button>
        <Button size="sm" variant="primary" loading={saving} disabled={long} onClick={() => void save()}>Save</Button>
      </div>
    </div>
  );
}
