import { expect, test } from "bun:test";
import type { Schema } from "@/api/client";
import { stoppedBy } from "./hooks";

const tom: Schema<"User"> = { id: 2, kind: "human", handle: "tom", name: "Tom", role: "admin", status: "", avatar_url: null, created_at: 0, deactivated_at: null };
const out: Schema<"Webhook"> = { id: 1, kind: "outgoing", name: "example.com", channel_id: null, user_id: null, url: "https://example.com/in", created_by: 2, created_at: 0 };

test("an outgoing webhook stops with its maker, and an incoming one does not", () => {
  expect(stoppedBy(out, [tom])).toBeUndefined();
  for (const gone of [{ ...tom, role: "member" as const }, { ...tom, deactivated_at: 5 }]) {
    expect(stoppedBy(out, [gone])).toEqual(gone);
    expect(stoppedBy({ ...out, kind: "incoming" }, [gone])).toBeUndefined();
  }
});
