import { lateDialog } from "./lateDialog";

/* The dialogs that open from a conversation or from anywhere: none is in the first load. */

export const useAddPeople = lateDialog(async () => (await import("@/features/people/AddPeople")).useAddPeople);
export const useChannelForm = lateDialog(async () => (await import("@/features/channels/ChannelForm")).useChannelForm);
export const useInvite = lateDialog(async () => (await import("@/features/invites/InvitePeople")).useInvite);
export const useNewMessage = lateDialog(async () => (await import("@/features/people/NewMessage")).useNewMessage);
export const usePalette = lateDialog(async () => (await import("@/features/palette/Palette")).usePalette);
export const useShortcuts = lateDialog(async () => (await import("@/features/palette/Shortcuts")).useShortcuts);
