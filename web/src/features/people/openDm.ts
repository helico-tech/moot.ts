import type { QueryClient } from "@tanstack/react-query";
import type { NavigateFunction } from "react-router";
import { call, words } from "@/api/client";
import { putChannel } from "@/api/events";
import { toast } from "@/components/ui/toast";

/** Opens the direct message with these people: the same people always have the same one. Says whether it did, and why not. */
export async function openDm(qc: QueryClient, navigate: NavigateFunction, userIds: number[]) {
  try {
    const channel = await call("dm.open", { users: userIds });
    putChannel(qc, channel);
    await navigate(`/c/${channel.id}`);
    return true;
  } catch (error) {
    toast(words(error), { kind: "error" });
    return false;
  }
}
