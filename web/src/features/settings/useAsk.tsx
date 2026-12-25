import { useRef, useState } from "react";
import { words } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";

type Question = {
  title: string;
  text: string;
  /** The verb of the title. */
  button: string;
  run: () => Promise<unknown>;
};

/** Asks before something that cannot be taken back: `dialog` stands on the page, and `ask` opens it. */
export function useAsk() {
  const [question, setQuestion] = useState<Question>(), [open, setOpen] = useState(false), [sending, setSending] = useState(false);
  const opener = useRef<Element>(null), done = useRef(false);
  const ask = (from: Element, next: Question) => {
    opener.current = from;
    done.current = false;
    setQuestion(next);
    setOpen(true);
  };
  const run = async () => {
    setSending(true);
    try {
      await question?.run();
      done.current = true;
      setOpen(false);
    } catch (error) {
      toast(words(error), { kind: "error" });
    }
    setSending(false);
  };
  // What was asked about is gone, and its button with it: then it is the start of the page. An item of a menu is gone too, and the button of the menu had the focus before.
  const back = () => done.current ? document.querySelector("main") : opener.current?.isConnected ? opener.current : null;
  const dialog = (
    <Dialog
      kind="confirm"
      title={question?.title ?? ""}
      text={question?.text}
      open={open}
      onOpenChange={setOpen}
      back={back}
      buttons={<><DialogClose /><Button variant="danger" loading={sending} onClick={() => void run()}>{question?.button}</Button></>}
    />
  );
  return { ask, dialog };
}
