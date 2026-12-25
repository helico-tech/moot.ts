/* Every shortcut of the app (ui.md, section 7). The dialog "Keyboard shortcuts" lists these and no others. */

/** What works wherever one is. `Mod` is ⌘ on Apple systems and Ctrl elsewhere. */
export const KEYS = {
  palette: "Mod+K",
  search: "Mod+F",
  newMessage: "Mod+Shift+K",
  previous: "Alt+Up",
  next: "Alt+Down",
  previousUnread: "Alt+Shift+Up",
  nextUnread: "Alt+Shift+Down",
  shortcuts: "Mod+/",
  nextArea: "F6",
  previousArea: "Shift+F6",
} as const;

type Shortcut = { keys: string[]; does: string };

export const SHORTCUTS: { place: string; list: Shortcut[] }[] = [
  {
    place: "Everywhere",
    list: [
      { keys: [KEYS.palette], does: "Jump to a conversation or an action" },
      { keys: [KEYS.search], does: "Search messages" },
      { keys: [KEYS.newMessage], does: "New message" },
      { keys: [KEYS.previous, KEYS.next], does: "Previous, next conversation" },
      { keys: [KEYS.previousUnread, KEYS.nextUnread], does: "Previous, next unread conversation" },
      { keys: [KEYS.shortcuts], does: "Keyboard shortcuts" },
      { keys: [KEYS.nextArea, KEYS.previousArea], does: "Next, previous part of the window" },
      { keys: ["Esc"], does: "Close what is open, then mark the conversation read" },
    ],
  },
  {
    place: "While you write",
    list: [
      { keys: ["Enter"], does: "Send" },
      { keys: ["Shift+Enter"], does: "New line" },
      { keys: ["Mod+B", "Mod+I"], does: "Bold, italic" },
      { keys: ["Up"], does: "Edit your last message, in an empty box" },
    ],
  },
  {
    place: "On a message",
    list: [
      { keys: ["Up", "Down"], does: "Previous, next message" },
      { keys: ["E"], does: "Edit" },
      { keys: ["R"], does: "React" },
      { keys: ["T"], does: "Reply in thread" },
      { keys: ["Delete"], does: "Delete" },
    ],
  },
];
