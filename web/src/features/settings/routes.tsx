import type { ReactNode } from "react";
import { Route } from "react-router";
import { HOME, Page } from "@/app/Page";
import { Admins } from "@/app/Shell";
import { usePhone } from "@/lib/phone";
import "./back";
import { FormSkeleton } from "./FormSkeleton";
import { InvitesSkeleton } from "./InvitesSkeleton";
import {
  BOTS, Bots, INVITES, Invites, LIST, NOTIFICATIONS, Notifications, People, PEOPLE, PROFILE, Profile, SESSIONS, Sessions, SETTINGS, Settings, type SettingsPage, TOKENS,
  Tokens, WEBHOOKS, Webhooks, WORKSPACE, Workspace,
} from "./pages";
import { PeopleSkeleton } from "./PeopleSkeleton";

/** `/settings`: on a phone the list of the pages, else the first of them. */
const First = () => usePhone()
  ? <Page title="Settings" back={HOME} loading={<InvitesSkeleton bare />}><Settings /></Page>
  : <Page title={PROFILE.name} back={HOME} loading={<FormSkeleton face fields={3} />}><Profile /></Page>;

const page = ({ name, to }: SettingsPage, shows: ReactNode, loading: ReactNode) => (
  <Route path={to} element={<Page title={name} back={SETTINGS} loading={loading}>{shows}</Page>} />
);

/** For the app's `Routes`, inside `Booted`. */
export const settingsRoutes = (
  <>
    <Route path={LIST} element={<First />} />
    {page(PROFILE, <Profile />, <FormSkeleton face fields={3} />)}
    {page(NOTIFICATIONS, <Notifications />, <FormSkeleton heading />)}
    {page(SESSIONS, <Sessions />, <FormSkeleton fields={2} />)}
    {page(TOKENS, <Tokens />, <InvitesSkeleton />)}
    {page(PEOPLE, <People />, <PeopleSkeleton />)}
    {page(INVITES, <Invites />, <InvitesSkeleton />)}
    <Route element={<Admins />}>
      {page(BOTS, <Bots />, <InvitesSkeleton />)}
      {page(WEBHOOKS, <Webhooks />, <InvitesSkeleton />)}
      {page(WORKSPACE, <Workspace />, <FormSkeleton />)}
    </Route>
  </>
);
