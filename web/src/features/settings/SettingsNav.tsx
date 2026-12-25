import { useLocation } from "react-router";
import type { Boot } from "@/api/events";
import { HOME } from "@/app/Page";
import { NavItem } from "@/components/ui/nav-item";
import { SectionLabel } from "@/components/ui/section-label";
import { LIST, ofWorkspace, PROFILE, type SettingsPage, YOURS } from "./pages";

/** What the sidebar is in settings. A phone has no room for it: there `/settings` leads to the other pages, and the arrow in the header out. */
export function SettingsNav({ boot }: { boot: Boot | undefined }) {
  const { pathname } = useLocation(), at = pathname === LIST ? PROFILE.to : pathname;
  const page = ({ name, to }: SettingsPage) => <NavItem key={to} name={name} to={to} selected={at === to} />;
  return (
    <nav aria-label="Settings" className="h-full overflow-y-auto px-2 py-3">
      <NavItem icon="chevron-left" name={HOME.label} to={HOME.to} />
      <SectionLabel>You</SectionLabel>
      {YOURS.map(page)}
      {boot && <><SectionLabel>Workspace</SectionLabel>{ofWorkspace(boot).map(page)}</>}
    </nav>
  );
}
