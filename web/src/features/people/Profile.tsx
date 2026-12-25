import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import type { Schema } from "@/api/client";
import { useBoot } from "@/app/boot";
import { RightPane } from "@/app/RightPane";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Tag } from "@/components/ui/tag";
import { useChannel } from "@/features/conversation/channels";
import { cn } from "@/lib/utils";
import { dotOf, titleOf } from "@/lib/people";
import { openDm } from "./openDm";

/** `/c/<channel>/u/<user>`: who somebody is. */
export function Profile() {
  const { channel: at, user: id } = useParams(), { channel } = useChannel(at), boot = useBoot(), { state } = useLocation();
  if (!channel) return null; // `Conversation` has said so
  const user = boot.users.find((user) => String(user.id) === id), to = `/c/${channel.id}`, list = `${to}/people`;
  return (
    <RightPane title="Profile" of={titleOf(channel, boot)} to={to} back={state?.from === list ? { label: "Back to people", to: list } : undefined}>
      {user ? <Card key={user.id} user={user} /> : <EmptyState icon="user" title="That person doesn’t exist." />}
    </RightPane>
  );
}

function Card({ user }: { user: Schema<"User"> }) {
  const qc = useQueryClient(), navigate = useNavigate(), { pathname } = useLocation(), boot = useBoot(), [opening, setOpening] = useState(false);
  const { id, name, handle, status, kind, deactivated_at } = user, presence = dotOf(user, boot), active = presence === "active";
  const write = async () => {
    setOpening(true);
    if (!(await openDm(qc, navigate, [id]))) setOpening(false);
  };
  return (
    <div className="flex flex-col items-start overflow-y-auto px-(--gutter) py-5">
      <Avatar user={user} size={72} />
      <h3 dir="auto" title={name} className="mt-4 line-clamp-2 max-w-full text-hero wrap-anywhere">{name}</h3>
      <p className="mt-1 flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
        <span title={`@${handle}`} className="truncate">@{handle}</span>
        {presence && (
          <>
            <span aria-hidden="true">·</span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className={cn("size-2 rounded-full", active ? "border-4 border-ok" : "border-2 border-control")} />
              {active ? "Active" : "Away"}
            </span>
          </>
        )}
        {kind === "bot" && <Tag>Bot</Tag>}
        {deactivated_at !== null && <Tag>Deactivated</Tag>}
      </p>
      {status && <p dir="auto" className="mt-2 max-w-full wrap-anywhere">{status}</p>}
      {id === boot.me.user.id ? <Button icon="edit" className="mt-5" onClick={() => navigate("/settings/profile", { state: { from: pathname } })}>Edit profile</Button>
        : deactivated_at === null && <Button icon="comment" variant="primary" loading={opening} className="mt-5" onClick={() => void write()}>Message</Button>}
    </div>
  );
}
