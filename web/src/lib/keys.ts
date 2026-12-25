/** Whether this is an Apple system, where Mod is ⌘ and not Ctrl. */
export const onApple = /Mac|iPhone|iPad/.test(navigator.platform);

const MODIFIERS = [["Alt", "⌥"], ["Shift", "⇧"], ["Mod", "⌘"]] as const; // in the order in which Apple writes them
const ARROWS: Record<string, string> = { Up: "↑", Down: "↓" };

/** A shortcut as this system writes it: "Mod+Shift+K" is ⇧⌘K, or Ctrl Shift K. */
export function shortcut(keys: string, apple = onApple) {
  const held = keys.split("+"), last = held.pop()!, key = ARROWS[last] ?? last;
  if (!apple) return [...held.map((name) => (name === "Mod" ? "Ctrl" : name)), key].join(" ");
  return MODIFIERS.filter(([name]) => held.includes(name)).map(([, sign]) => sign).join("") + key;
}

type Press = Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;
const NAMES: Record<string, string> = { Up: "ArrowUp", Down: "ArrowDown", Esc: "Escape" };

/** Whether this press is that shortcut: `pressed(event, "Mod+K")`. */
export function pressed(event: Press, keys: string, apple = onApple) {
  const held = keys.split("+"), key = held.pop()!, mod = held.includes("Mod");
  const letter = /^[A-Z]$/.test(key), sign = !letter && key.length === 1;
  if (event.altKey !== held.includes("Alt") || event.metaKey !== (mod && apple) || event.ctrlKey !== (mod && !apple)) return false;
  if (!sign && event.shiftKey !== held.includes("Shift")) return false; // on some keyboards a "/" needs Shift
  if (event.key.toLowerCase() === (NAMES[key] ?? key).toLowerCase()) return true;
  return letter && /[^\x20-\x7e]/.test(event.key) && event.code === `Key${key}`; // a keyboard for another script
}
