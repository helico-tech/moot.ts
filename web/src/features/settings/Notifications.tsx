import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { call, type Schema, words } from "@/api/client";
import { useBoot } from "@/app/boot";
import { pushState, type Push, turnOff, turnOn } from "@/app/push";
import { Field } from "@/components/ui/field";
import { FormNotice } from "@/components/ui/form-notice";
import { RadioGroup } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { putUser } from "./cache";
import { Content } from "./Content";

const LEVELS: { value: Schema<"Notify">; label: string }[] = [
  { value: "mentions", label: "Mentions, direct messages and my threads" }, { value: "all", label: "Every message" }, { value: "none", label: "Nothing" },
];

/** Why it cannot be switched on here, and what helps. */
const WHY: Partial<Record<Push, string>> = {
  blocked: "Your browser blocks notifications from moot. Allow them in the browser’s site settings.",
  http: "Needs HTTPS. Until then you’ll see counts in the sidebar and the tab.",
  iphone: "Add moot to your Home Screen first: Share, then Add to Home Screen.",
  unknown: "This browser can’t show notifications from moot.",
};

/** `/settings/notifications` */
export function Notifications() {
  const { me } = useBoot(), qc = useQueryClient(), id = me.user.id;
  const [push, setPush] = useState<Push>(), [busy, setBusy] = useState(false), [picked, setPicked] = useState<Schema<"Notify">>();

  // It can change in the browser's settings while this page is open.
  useEffect(() => {
    let here = true;
    const look = () => void pushState(id).then((now) => { if (here) setPush(now); });
    look();
    window.addEventListener("focus", look);
    return () => { here = false; window.removeEventListener("focus", look); };
  }, [id]);

  const flip = async (on: boolean) => {
    setBusy(true);
    try {
      setPush(on ? await turnOn(id) : await turnOff());
    } catch (error) {
      toast(words(error), { kind: "error" });
      setPush(await pushState(id));
    }
    setBusy(false);
  };
  const pick = async (notify: Schema<"Notify">) => {
    setPicked(notify);
    try {
      const saved = await call("user.update", { notify });
      putUser(qc, saved.user, saved.notify);
    } catch (error) {
      toast(words(error), { kind: "error" });
    }
    setPicked((now) => (now === notify ? undefined : now));
  };

  const why = push && WHY[push];
  return (
    <Content>
      <section className="flex flex-col gap-4">
        <h2 className="text-sm font-semibold">On this device</h2>
        {why && <FormNotice kind={push === "blocked" ? "warn" : "info"}>{why}</FormNotice>}
        <Switch
          label="Show notifications on this device, even when moot is closed."
          checked={push === "on"}
          disabled={push === undefined || why !== undefined}
          readOnly={busy}
          aria-busy={busy || undefined}
          onCheckedChange={(on) => void flip(on)}
        />
      </section>
      <section className="mt-8 border-t pt-6">
        <Field label="Notify me about" hint="Set one channel apart with the bell at its top.">
          <RadioGroup options={LEVELS} value={picked ?? me.notify} onValueChange={(level) => void pick(level)} />
        </Field>
      </section>
    </Content>
  );
}
