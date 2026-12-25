import type { Schema } from "@/api/client";

/** Where the cache keeps the webhooks. No event tells of them: they are read again when a page with them is opened. */
export const WEBHOOKS = ["webhook.list"];

/** The one who made it, when that is why it has stopped: only an admin who is still here may have events sent out. */
export function stoppedBy({ kind, created_by }: Schema<"Webhook">, users: Schema<"User">[]) {
  if (kind === "incoming") return;
  const maker = users.find(({ id }) => id === created_by);
  return maker && (maker.role === "member" || maker.deactivated_at !== null) ? maker : undefined;
}

/** How to try an address, on a command line. */
export const curl = (url: string) => `curl -H 'Content-Type: application/json' -d '{"text":"Hello from curl"}' '${url}'`;
