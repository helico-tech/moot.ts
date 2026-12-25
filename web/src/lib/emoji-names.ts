/** Runs while the web app is built (`with { type: "macro" }`), so that the page gets the short names and not the whole list. As text: Bun writes an object out again at each use. */
import { nameToEmoji } from "gemoji";
export const emojiNames = () => JSON.stringify(nameToEmoji);
