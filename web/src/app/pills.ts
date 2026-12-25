import { createContext } from "react";

/** The numbers of all conversations together, and of all but the one that is open: for the browser's tab, and the back arrow of a phone. */
export const Pills = createContext({ all: 0, others: 0 });
