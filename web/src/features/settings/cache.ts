import type { QueryClient } from "@tanstack/react-query";
import type { Schema } from "@/api/client";
import { BOOT, type Boot } from "@/api/events";

/** Somebody as an answer has them, for your own changes: their event says the same, before or after. */
export const putUser = (qc: QueryClient, user: Schema<"User">, notify?: Schema<"Notify">) =>
  qc.setQueryData<Boot>(BOOT, (boot) => boot && {
    ...boot,
    me: user.id === boot.me.user.id ? { user, notify: notify ?? boot.me.notify } : boot.me,
    users: boot.users.some(({ id }) => id === user.id) ? boot.users.map((old) => (old.id === user.id ? user : old)) : [...boot.users, user],
  });
