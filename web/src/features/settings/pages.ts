import type { Boot } from "@/api/events";
import { isAdmin } from "@/app/boot";
import { late } from "@/app/Pane";

/* The pages of settings: where they are, and what they show. They come in one file, which the menus with Settings in them fetch when they open. */

export type SettingsPage = { name: string; to: string };
export const PROFILE = { name: "Profile", to: "/settings/profile" };
export const NOTIFICATIONS = { name: "Notifications", to: "/settings/notifications" };
export const SESSIONS = { name: "Password and sessions", to: "/settings/sessions" };
export const TOKENS = { name: "Access tokens", to: "/settings/tokens" };
export const PEOPLE = { name: "People", to: "/settings/people" };
export const INVITES = { name: "Invites", to: "/settings/invites" };
export const BOTS = { name: "Bots", to: "/settings/bots" };
export const WEBHOOKS = { name: "Webhooks", to: "/settings/webhooks" };
export const WORKSPACE = { name: "Workspace", to: "/settings/workspace" };

/** The list of them on a phone. Where there is room for the navigation it is Profile. */
export const LIST = "/settings";
/** The way back from each of them on a phone. */
export const SETTINGS = { label: "Back to settings", to: LIST };

export const YOURS = [PROFILE, NOTIFICATIONS, SESSIONS, TOKENS];
/** Those about the workspace: some are for admins alone. */
export const ofWorkspace = (boot: Boot) => [PEOPLE, INVITES, ...(isAdmin(boot) ? [BOTS, WEBHOOKS, WORKSPACE] : [])];

const load = () => import("./Settings");
type Pages = Awaited<ReturnType<typeof load>>;
const page = (name: keyof Pages) => late(async () => ({ default: (await load())[name] }));
export const Settings = page("Settings");
export const Profile = page("Profile");
export const Notifications = page("Notifications");
export const Sessions = page("Sessions");
export const Tokens = page("Tokens");
export const People = page("People");
export const Invites = page("Invites");
export const Bots = page("Bots");
export const Webhooks = page("Webhooks");
export const Workspace = page("Workspace");
