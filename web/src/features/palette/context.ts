import { createContext } from "react";
import type { From } from "@/app/lateDialog";

/** What can be opened from anywhere in the app. */
export type Commands = Record<"palette" | "newMessage" | "newChannel" | "invite" | "shortcuts", (from: From) => void>;

const nothing = () => {};
export const CommandsContext = createContext<Commands>({ palette: nothing, newMessage: nothing, newChannel: nothing, invite: nothing, shortcuts: nothing });
