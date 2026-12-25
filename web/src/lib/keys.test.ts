import { expect, test } from "bun:test";
import { pressed, shortcut } from "./keys";

test.each([
  ["Mod+K", "⌘K", "Ctrl K"],
  ["Mod+Shift+K", "⇧⌘K", "Ctrl Shift K"],
  ["Alt+Shift+Up", "⌥⇧↑", "Alt Shift ↑"],
  ["Mod+/", "⌘/", "Ctrl /"],
  ["Esc", "Esc", "Esc"],
])("%s is %s on Apple systems and %s elsewhere", (keys, apple, other) => {
  expect(shortcut(keys, true)).toBe(apple);
  expect(shortcut(keys, false)).toBe(other);
});

const press = (key: string, more: Partial<KeyboardEvent> = {}) => ({ key, code: "", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...more });

test.each([
  ["Mod+K", press("k", { metaKey: true }), true, false],
  ["Mod+K", press("K", { ctrlKey: true }), false, true],
  ["Mod+K", press("K", { ctrlKey: true, shiftKey: true }), false, false],
  ["Mod+K", press("л", { code: "KeyK", ctrlKey: true }), false, true],
  ["Mod+Shift+K", press("K", { ctrlKey: true, shiftKey: true }), false, true],
  ["Mod+/", press("/", { ctrlKey: true, shiftKey: true }), false, true],
  ["Alt+Up", press("ArrowUp", { altKey: true }), true, true],
  ["Alt+Up", press("ArrowUp", { altKey: true, shiftKey: true }), false, false],
  ["F6", press("F6"), true, true],
  ["F6", press("F6", { shiftKey: true }), false, false],
])("%s and a press of %o", (keys, event, apple, other) => {
  expect([pressed(event, keys, true), pressed(event, keys, false)]).toEqual([apple, other]);
});
