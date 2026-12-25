import { BrowserRouter, Outlet, Route, Routes } from "react-router";
import { ChannelsSkeleton, NewChannel } from "@/features/channels/ChannelsFrame";
import { Conversation } from "@/features/conversation/Conversation";
import { People } from "@/features/people/People";
import { Profile } from "@/features/people/Profile";
import { SearchSkeleton } from "@/features/search/SearchSkeleton";
import { settingsRoutes } from "@/features/settings/routes";
import { useBoot } from "./boot";
import { ThreadPane } from "@/features/thread/ThreadPane";
import { Home } from "./Home";
import { NotFound } from "./NotFound";
import { HOME, Page } from "./Page";
import { late, Pane } from "./Pane";
import { useWorker } from "./push";
import { Booted, Shell } from "./Shell";

const Invite = late(() => import("@/features/auth/Invite"));
const Login = late(() => import("@/features/auth/Login"));
const Reset = late(() => import("@/features/auth/Reset"));
const Setup = late(() => import("@/features/auth/Setup"));
const Channels = late(() => import("@/features/channels/Channels"));
const Search = late(() => import("@/features/search/Search"));
const Controls = late(() => import("@/features/kit/Controls"));
const Dialogs = late(() => import("@/features/kit/Dialogs"));
const Foundations = late(() => import("@/features/kit/Foundations"));
const Lists = late(() => import("@/features/kit/Lists"));
const KitMessages = late(() => import("@/features/kit/Messages"));
const Overlays = late(() => import("@/features/kit/Overlays"));

/** Around every page that needs a sign-in: a press on a notification leads to its message. */
function Notified() {
  const boot = useBoot();
  useWorker(boot.me.user.id);
  return <Outlet context={boot} />;
}

export function Pages() {
  return (
    <BrowserRouter>
      <Pane whole>
        <Routes>
          <Route path="/kit/foundations" element={<Foundations />} />
          <Route path="/kit/controls" element={<Controls />} />
          <Route path="/kit/lists" element={<Lists />} />
          <Route path="/kit/messages/*" element={<KitMessages />} />
          <Route path="/kit/overlays" element={<Overlays />} />
          <Route path="/kit/dialogs" element={<Dialogs />} />
          <Route path="/setup" element={<Setup />} />
          <Route path="/login" element={<Login />} />
          <Route path="/invite" element={<Invite />} />
          <Route path="/reset" element={<Reset />} />
          <Route element={<Shell />}>
            <Route element={<Booted />}>
              <Route element={<Notified />}>
                <Route path="/" element={<Home />} />
                <Route path="/c/:channel" element={<Conversation />}>
                  <Route path="people" element={<People />} />
                  <Route path="u/:user" element={<Profile />} />
                  <Route path="t/:message" element={<ThreadPane />} />
                </Route>
                <Route path="/channels" element={<Page title="Channels" back={HOME} action={<NewChannel />} loading={<ChannelsSkeleton />}><Channels /></Page>} />
                <Route path="/search" element={<Page title="Search" back={HOME} fill loading={<SearchSkeleton />}><Search /></Page>} />
                {settingsRoutes}
              </Route>
            </Route>
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Pane>
    </BrowserRouter>
  );
}
