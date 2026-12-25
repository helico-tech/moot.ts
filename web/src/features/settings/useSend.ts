import { useState } from "react";
import { ApiError, words } from "@/api/client";

type Wrong<F extends string> = Partial<Record<F, string>>;

/** For a form: sends it, and says what is wrong with which of its `fields`, or with all of it. */
export function useSend<F extends string>(...fields: F[]) {
  const [sending, setSending] = useState(false), [wrong, setWrong] = useState<Wrong<F>>({}), [failure, setFailure] = useState<string>();
  /** `missing`: what one can tell without the server. Then it is not sent. Gives whether it is done. */
  const send = async (work: () => Promise<unknown>, missing: Partial<Record<F, string | false>> = {}) => {
    const known = Object.fromEntries(Object.entries(missing).filter(([, why]) => why)) as Wrong<F>;
    setWrong(known);
    setFailure(undefined);
    if (Object.keys(known).length > 0) return false;
    setSending(true);
    let done = false;
    try {
      await work();
      done = true;
    } catch (error) {
      const field = error instanceof ApiError && fields.find((name) => name === error.field);
      if (field) setWrong({ [field]: words(error) } as Wrong<F>);
      else setFailure(words(error));
    }
    setSending(false);
    return done;
  };
  const reset = () => { setWrong({}); setFailure(undefined); };
  return { send, sending, wrong, failure, reset };
}
