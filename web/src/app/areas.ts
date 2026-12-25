/** The parts of the window that F6 goes through, in the order of ui.md, section 7: each with what gets the focus in it, the best one first. */
const AREAS = [
  { at: "nav", focus: ["[data-slot=nav-item][aria-current=page]", "[data-slot=nav-item][tabindex='0']", "a, button"] },
  { at: "main", focus: ["[role=log] article[tabindex='0']"] },
  { at: "main [data-slot=composer]", focus: ["textarea"] },
  { at: "aside", focus: [] },
];

/** The focus goes to the next part, or to the one before. While a toast shows, F6 is for that one: Base UI sees to it. */
export function moveArea(step: 1 | -1) {
  const shown = AREAS.flatMap(({ at, focus }) => {
    const el = document.querySelector<HTMLElement>(at);
    return el?.checkVisibility({ visibilityProperty: true }) ? [{ el, focus }] : [];
  });
  if (shown.length === 0) return;
  const from = shown.findLastIndex(({ el }) => el.contains(document.activeElement));
  const { el, focus } = shown[from < 0 ? (step > 0 ? 0 : shown.length - 1) : (from + step + shown.length) % shown.length]!;
  (focus.map((selector) => el.querySelector<HTMLElement>(selector)).find((found) => found !== null) ?? el).focus();
}
