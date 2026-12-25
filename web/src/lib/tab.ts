import { createContext } from "react";

/** Whether Tab stops at what is in a message. The list of messages is one stop: only those in the message that Tab goes to are more. */
export const InTab = createContext<0 | -1>(0);
