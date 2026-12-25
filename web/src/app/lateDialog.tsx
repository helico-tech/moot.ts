import { type MouseEvent, type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { words } from "@/api/client";
import { toast } from "@/components/ui/toast";
import { renew } from "./Pane";

/** What was pressed, to give the focus back to. */
export type From = Pick<MouseEvent, "currentTarget">;
/** `dialog` stands beside what opens it, and `ask` opens it. */
type Asked = { ask: (from: From) => void; dialog: ReactNode };

/** The hook of a dialog that is loaded when it is first asked for. `fetch` gets it before that. */
export function lateDialog<Args extends unknown[]>(load: () => Promise<(...args: Args) => Asked>) {
  let useIt: ((...args: Args) => Asked) | undefined;
  const get = async () => { useIt ??= await load(); };
  function There({ args, from }: { args: Args; from: From }) {
    const { ask, dialog } = useIt!(...args), open = useEffectEvent(() => ask(from));
    useEffect(() => open(), [from]);
    return dialog;
  }
  function useLate(...args: Args): Asked {
    const [from, setFrom] = useState<From>();
    const ask = ({ currentTarget }: From) => {
      const from = { currentTarget }; // each time another one, and an event has none any more once it is over
      if (useIt) return setFrom(from);
      get().then(() => setFrom(from), async (why: unknown) => { if (!(await renew())) toast(words(why), { kind: "error" }); });
    };
    return { ask, dialog: from && <There args={args} from={from} /> };
  }
  return Object.assign(useLate, { fetch: () => void get().catch(() => {}) }); // whoever then asks for it hears of a failure
}
