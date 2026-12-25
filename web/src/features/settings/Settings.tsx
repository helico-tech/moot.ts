import { useBoot } from "@/app/boot";
import { ListRow } from "@/components/ui/list-row";
import { Content } from "./Content";
import { BOTS, INVITES, NOTIFICATIONS, ofWorkspace, PEOPLE, PROFILE, SESSIONS, type SettingsPage, TOKENS, WEBHOOKS, WORKSPACE, YOURS } from "./pages";

export { Bots } from "./Bots";
export { Invites } from "./Invites";
export { Notifications } from "./Notifications";
export { People } from "./People";
export { Profile } from "./Profile";
export { Sessions } from "./Sessions";
export { Tokens } from "./Tokens";
export { Webhooks } from "./Webhooks";
export { Workspace } from "./Workspace";

/** `/settings` on a phone, which has no room for the navigation: the way to every page. */
export function Settings() {
  const boot = useBoot(), { me, workspace } = boot;
  const about: Record<string, string> = {
    [PROFILE.to]: me.user.name,
    [NOTIFICATIONS.to]: "What moot tells you about",
    [SESSIONS.to]: "Where you are signed in",
    [TOKENS.to]: "For the CLI, a script or an agent",
    [PEOPLE.to]: "Everyone who is here",
    [INVITES.to]: "Links that let people in",
    [BOTS.to]: "Accounts for programs",
    [WEBHOOKS.to]: "For other tools",
    [WORKSPACE.to]: workspace.name,
  };
  const group = (name: string, pages: SettingsPage[]) => (
    <section className="not-first:mt-6">
      <h2 className="mb-1 text-xs font-medium text-faint">{name}</h2>
      <ul aria-label={name} className="-mx-2">{pages.map(({ name, to }) => <ListRow key={to} title={name} text={about[to]} to={to} onward />)}</ul>
    </section>
  );
  return <Content>{group("You", YOURS)}{group("Workspace", ofWorkspace(boot))}</Content>;
}
