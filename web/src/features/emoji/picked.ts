import { createContext } from "react";

/** What a press on an emoji does. The grid is loaded late and gets no props. */
export const Picked = createContext<(emoji: string) => void>(() => {});
