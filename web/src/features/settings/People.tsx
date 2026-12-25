import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { call, type Schema, words } from "@/api/client";
import { isAdmin, useBoot } from "@/app/boot";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { CopyField } from "@/components/ui/copy-field";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormNotice } from "@/components/ui/form-notice";
import { SearchInput } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { Tag } from "@/components/ui/tag";
import { toast } from "@/components/ui/toast";
import { isLocal, useInvite } from "@/features/invites/InvitePeople";
import { openDm } from "@/features/people/openDm";
import { useFinder } from "@/lib/find";
import { putUser } from "./cache";
import { Content } from "./Content";
import { Once } from "./NewToken";
import { type Action, RowActions } from "./RowActions";
import { useAsk } from "./useAsk";

type User = Schema<"User">;
type Role = Schema<"Role">;
const TAG: Partial<Record<Role, string>> = { owner: "Owner", admin: "Admin" };

/** `/settings/people`: everyone who is here, and for an admin what they may do and whether they may come in. */
export function People() {
  const boot = useBoot(), { me: { user: me }, users } = boot, admin = isAdmin(boot);
  const qc = useQueryClient(), navigate = useNavigate(), { contains } = useFinder(), [typed, setTyped] = useState("");
  const { ask: invite, dialog } = useInvite(), { ask, dialog: asks } = useAsk(), { make, dialog: link } = useResetLink();

  const change = async (work: Promise<User>) => {
    try { putUser(qc, await work); } catch (error) { toast(words(error), { kind: "error" }); }
  };
  /** What an admin can do: nothing to an owner, unless they are one too, and nothing to themselves. */
  const actions = (user: User): Action[] => {
    if (!admin || user.id === me.id || (user.role === "owner" && me.role !== "owner")) return [];
    const role = (role: Role, label: string): Action[] =>
      user.role === role ? [] : [{ label, icon: "user", run: () => void change(call("user.set_role", { user: user.id, role })) }];
    return [
      ...(me.role === "owner" ? role("owner", "Make owner") : []),
      ...role("admin", "Make admin"),
      ...role("member", "Make member"),
      { label: "Password reset link", icon: "key", run: (from) => void make(from, user) },
      { label: "Deactivate", icon: "close", danger: true, run: (from) => ask(from, {
        title: `Deactivate ${user.name}?`,
        text: "They are signed out everywhere and can’t come back until you reactivate them. Their messages stay. Bots whose token they made, and outgoing webhooks they made, stop until an admin makes new ones.",
        button: "Deactivate",
        run: async () => putUser(qc, await call("user.deactivate", { user: user.id })),
      }) },
    ];
  };

  const wanted = typed.trim();
  const found = users
    .filter(({ kind, name, handle }) => kind === "human" && (contains(name, wanted) || contains(`@${handle}`, wanted)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const here = found.filter(({ deactivated_at }) => deactivated_at === null), gone = admin ? found.filter(({ deactivated_at }) => deactivated_at !== null) : [];
  // shortcut: every row is drawn, make it a virtual list when a team has more than some hundred people
  const row = (user: User, shown: Action[], behind: Action[] = []) => (
    <ListRow
      key={user.id}
      start={<Avatar user={user} />}
      title={user.name}
      tags={TAG[user.role] && <Tag>{TAG[user.role]}</Tag>}
      text={`@${user.handle}`}
      actions={shown.length + behind.length > 0 && <RowActions about={user.name} shown={shown} behind={behind} />}
    />
  );
  return (
    <Content>
      <div className="flex gap-2">
        <SearchInput aria-label="Find someone" placeholder="Find someone" value={typed} onValueChange={setTyped} className="flex-1" />
        <Button variant="primary" onClick={invite}>Invite people</Button>
      </div>
      {here.length > 0 && (
        <ul aria-label="People" className="-mx-2 mt-4">
          {here.map((user) => row(user, user.id === me.id ? [] : [{ label: "Message", icon: "comment", run: () => void openDm(qc, navigate, [user.id]) }], actions(user)))}
        </ul>
      )}
      {gone.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-semibold">Deactivated</h2>
          <ul aria-label="Deactivated" className="-mx-2">
            {gone.map((user) => row(user, user.role === "owner" && me.role !== "owner" ? [] : [
              { label: "Reactivate", icon: "user", run: () => { document.querySelector("main")?.focus(); void change(call("user.reactivate", { user: user.id })); } },
            ]))}
          </ul>
        </section>
      )}
      {here.length + gone.length === 0 && <EmptyState inline icon="search" title={`Nobody matches “${wanted}”`} />}
      {dialog}
      {asks}
      {link}
    </Content>
  );
}

/** The dialog with a link for a new password. The link is made first: there is nothing to fill in. */
function useResetLink() {
  const [made, setMade] = useState<{ user: User; url: string }>(), [open, setOpen] = useState(false), opener = useRef<Element>(null);
  const make = async (from: Element, user: User) => {
    opener.current = from;
    try {
      const { url } = await call("user.reset_link", { user: user.id });
      setMade({ user, url });
      setOpen(true);
    } catch (error) {
      toast(words(error), { kind: "error" });
    }
  };
  const dialog = (
    <Dialog
      title="Password reset link"
      open={open}
      onOpenChange={setOpen}
      once
      back={() => (opener.current?.isConnected ? opener.current : null)}
      buttons={<DialogClose>Done</DialogClose>}
    >
      {made && (
        <Once>
          {isLocal(made.url) && <FormNotice kind="warn">This link works only on this computer. Put moot on an address others can open (see “Run it for your team” in the README), then make a new link.</FormNotice>}
          <CopyField label="Reset link" value={made.url} />
          <p>With this link {made.user.name} can choose a new password, once, within 24 hours. Copy it now. You won’t see it again.</p>
        </Once>
      )}
    </Dialog>
  );
  return { make, dialog };
}
