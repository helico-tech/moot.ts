import { createContext, type MouseEvent } from "react";

/** What was pressed, to give the focus back to. */
export type From = Pick<MouseEvent, "currentTarget">;

/** What can be opened from anywhere in the app. */
export type Commands = Record<"palette" | "newMessage" | "newChannel" | "invite" | "shortcuts", (from: From) => void>;

const nothing = () => {};
export const CommandsContext = createContext<Commands>({ palette: nothing, newMessage: nothing, newChannel: nothing, invite: nothing, shortcuts: nothing });
