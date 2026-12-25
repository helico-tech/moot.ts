import type { Message } from "@/api/messages";
import { store } from "@/lib/store";

type Editing = { id: number; thread: number | null; back: Element | null };
const editing = store<Editing | null>(null);

/** Turns the text of one of your own messages into a box, in the conversation or in the pane of `thread`. The focus comes back to where it is now. */
export const startEditing = ({ id }: Pick<Message, "id">, thread: number | null = null) => editing.set({ id, thread, back: document.activeElement });

/** Whether this one is being edited there. */
export const useEditing = (id: number, thread: number | null) => editing.use((now) => now?.id === id && now.thread === thread);

/** The box goes, and the focus goes back: to the composer, or to the message. */
export function stopEditing() {
  const now = editing.get();
  if (!now) return;
  editing.set(null);
  const { id, back } = now;
  requestAnimationFrame(() => (back?.isConnected && back !== document.body ? (back as HTMLElement) : articleOf(id))?.focus({ preventScroll: true }));
}

/** The message on the page, when it is there: that of the pane, or else that of the conversation. */
export const articleOf = (id: number) => [...document.querySelectorAll<HTMLElement>(`article[data-message="${id}"]`)].findLast((el) => el.checkVisibility({ visibilityProperty: true })) ?? null;

/** Where one writes in this pane or page, or all of it: where there is no box, and on a touch screen, where that would bring the keyboard. */
export const boxIn = (part: HTMLElement | null | undefined) =>
  (matchMedia("(pointer: coarse)").matches ? null : part?.querySelector<HTMLElement>("[data-slot=composer] textarea")) ?? part ?? null;

/** What gets the focus when this message is deleted: the next one, or the one before it, or where one writes. One with answers leaves its place. */
export function besides({ id, reply_count }: Message) {
  const article = articleOf(id);
  if (!article || reply_count > 0) return article;
  const all = [...(article.closest("[role=log]")?.querySelectorAll<HTMLElement>("article") ?? [])], at = all.indexOf(article);
  return all[at + 1] ?? all[at - 1] ?? boxIn(article.closest<HTMLElement>("aside, main"));
}
