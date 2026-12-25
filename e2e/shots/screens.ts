import { expect, type Locator, type Page } from "@playwright/test";
import type { Output } from "../../web/src/api/client";
import type { TestServer } from "../fixtures";
import { callerOf, MIA, OWNER, PRIYA, signIn, TOM, type Who } from "../person";
import { toStart } from "../scroll";
import type { Serve } from "../server";

/**
 * The last milestone whose rows of the catalogue are all in `screens`. The story that builds the last screen of a milestone
 * raises it, not the first one (docs/design/testing.md, section 3).
 */
export const MILESTONE: `M${number}` = "M0";

export type Screen = {
  /** The row in the screen catalogue of docs/design/ui.md, section 10. */
  id: string;
  path: string | ((server: TestServer) => Promise<string>);
  /** Which server: the demo team, signed in as Mia, unless this and `as` say otherwise. */
  server?: Serve["kind"];
  as?: "nobody" | Who;
  env?: Serve["env"];
  /** Before the page opens: `page.route`, for an answer that is slow, wrong, or has a random link in it. */
  before?: (page: Page, server: TestServer) => Promise<unknown>;
  /** From the open page to the state: clicks and types as a person would. Never sets state inside the app. */
  reach?: (page: Page, server: TestServer) => Promise<unknown>;
  /** Something on it stays busy: a loading state, or a spinner in the kit. */
  busy?: true;
  /** What the browser may complain about, because this state needs a fault. */
  allow?: RegExp[];
};

const start = (page: Page) => page.getByRole("button", { name: "Start moot" }).click();
const wrongPassword = async (page: Page) => {
  await page.getByRole("textbox", { name: "Handle" }).fill("mia");
  await page.getByRole("textbox", { name: "Password" }).fill("not the right one");
  await page.getByRole("button", { name: "Sign in" }).click();
};

/** An invite link, for somebody who is signed out. `ended`: Mia has cancelled it since. */
const inviteLink = (ended = false) => async (server: TestServer) => {
  const api = callerOf(server, MIA), { url, invite } = await api("invite.create", {});
  if (ended) await api("invite.revoke", { invite_id: invite.id });
  return url;
};
/** Two runs give the same picture: the link has a token that is not random, and for this computer a port that is not either. */
const sameLink = (page: Page) => page.route("**/api/v1/invite.create", async (route) => {
  const response = await route.fetch(), made = (await response.json()) as Output<"invite.create">, { protocol, origin } = new URL(made.url);
  await route.fulfill({ response, json: { ...made, url: `${protocol === "https:" ? origin : "http://localhost:8484"}/invite#demo-link-not-real` } });
});
/** A server that Mia has just set up, on which she is alone. */
const ownServer = async (page: Page, server: TestServer) => { await server.setup(); await signIn(page.context(), server, OWNER); };
const invitePeople = async (page: Page) => {
  await page.getByRole("button", { name: "Invite people" }).first().click();
  await page.getByRole("dialog", { name: "Invite people" }).waitFor();
};
const createLink = async (page: Page) => {
  await invitePeople(page);
  await page.getByRole("button", { name: "Create link" }).click();
  await page.getByRole("group", { name: "Invite link" }).waitFor();
};

const newChannel = async (page: Page) => {
  await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("dialog", { name: "New channel" }).waitFor();
};
/** An item of the menu ⋯ in the header of a channel. */
const inMenu = (item: string) => async (page: Page) => {
  await page.getByRole("main").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

/** Opens the palette: a phone has the box for it at the top of its list. */
const openPalette = (typed = "") => async (page: Page) => {
  if (page.viewportSize()!.width < 700) await page.getByRole("button", { name: "Jump to or search" }).click();
  else await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog").getByRole("combobox").fill(typed);
};
/** Picks people in a dialog that has a field for them. */
const pickPeople = async (page: Page, ...names: string[]) => {
  const field = page.getByRole("dialog").getByRole("combobox");
  for (const name of names) { await field.pressSequentially(name); await field.press("Enter"); }
};
const newMessage = async (page: Page) => {
  await page.getByRole("button", { name: "New message" }).click();
  await page.getByRole("dialog", { name: "New message" }).waitFor();
};
/** The profile of somebody, beside `#general`. */
const profileOf = (handle: string) => async (server: TestServer) => {
  const { users } = await callerOf(server, MIA)("client.boot", {});
  return `/c/general/u/${users.find((user) => user.handle === handle)!.id}`;
};
const found = (page: Page) => page.getByRole("list", { name: "Messages found" }).getByRole("listitem").first().waitFor();
/** The server is gone, and by the clock of the browser it has been for so long. */
const gone = (seconds: number, text: string) => async (page: Page, server: TestServer) => {
  await server.stop();
  const now = await page.evaluate(() => Date.now());
  await page.waitForTimeout(500);
  await page.clock.setFixedTime(now + seconds * 1000);
  await page.getByText(text).waitFor();
};

/** The message with these words, on the screen. What is older than the first page comes in while one scrolls up. */
const at = async (page: Page, text: string) => {
  const article = page.locator("[role=log] article").filter({ hasText: text }).first(); // not by role: a sheet over the page hides it from that
  await page.getByRole("log").first().waitFor();
  await expect(async () => {
    if (await article.count() === 0) await page.getByRole("log").first().evaluate((el) => { el.scrollTop -= el.clientHeight / 2; });
    await article.scrollIntoViewIfNeeded({ timeout: 200 });
  }).toPass({ intervals: [50] });
  return article;
};
const toMessage = (text: string) => async (page: Page) => { await at(page, text); };
/** The menu of a message: ⋯ beside it, and on a phone a long press. */
const messageMenu = (text: string) => async (page: Page) => {
  const article = await at(page, text);
  if (page.viewportSize()!.width >= 700) {
    await article.hover();
    await article.getByRole("button", { name: /^More for .* message$/ }).click();
    return page.getByRole("menu").waitFor();
  }
  const words = article.locator("[data-slot=message-text]"), box = (await words.boundingBox())!, finger = { pointerType: "touch", isPrimary: true, clientX: box.x + 5, clientY: box.y + 5 };
  await words.dispatchEvent("pointerdown", finger);
  await page.locator("[data-slot=sheet]").waitFor();
  await words.dispatchEvent("pointerup", finger);
};
const inMessageMenu = (text: string, item: string) => async (page: Page) => {
  await messageMenu(text)(page);
  await page.getByRole(page.viewportSize()!.width < 700 ? "button" : "menuitem", { name: item, exact: true }).click();
};
/** Keeps the mouse on a message, which `settled` takes away: the focus of the keyboard shows the same. */
const onMessage = (text: string) => async (page: Page) => {
  const article = await at(page, text);
  await article.focus();
  await page.keyboard.press("ArrowUp"); // from the keyboard, so that it shows
  await page.keyboard.press("ArrowDown");
};
/** The direct messages of Mia with these people. */
const directWith = (...handles: string[]) => async (server: TestServer) => `/c/${(await callerOf(server, MIA)("dm.open", { users: handles })).id}`;

/** One page up in `#general`, and then Tom writes. */
const scrolledUp = async (page: Page, server: TestServer) => {
  await page.getByRole("log").evaluate((el) => { el.scrollTop -= el.clientHeight; });
  await page.getByRole("button", { name: "Jump to latest" }).waitFor();
  const api = callerOf(server, TOM), { channels } = await api("client.boot", {}), channel = channels.find(({ name }) => name === "general")!.id;
  for (const text of ["Van is loaded.", "Leaving in ten minutes.", "Anyone need something from town?"]) await api("message.send", { channel, text });
  await page.getByRole("button", { name: "3 new messages" }).waitFor();
};

/** A link with which Priya chooses a new password. `used`: she has. */
const resetLink = (used = false) => async (server: TestServer) => {
  const { url } = await callerOf(server, MIA)("user.reset_link", { user: "priya" });
  if (used) await fetch(`${server.url}/api/v1/auth.reset_password`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: new URL(url).hash.slice(1), password: "ten or more" }) });
  return url;
};
/** Two runs give the same picture: what this operation shows once is not random. */
const sameSecret = (op: "user.reset_link" | "token.create" | "webhook.create") => (page: Page) => page.route(`**/api/v1/${op}`, async (route) => {
  const response = await route.fetch(), made = (await response.json()) as { url?: string; secret?: string };
  const url = made.url && `http://localhost:8484${op === "user.reset_link" ? "/reset#" : "/hooks/"}demo-link-not-real`;
  await route.fulfill({ response, json: { ...made, ...(url && { url }), ...(made.secret && { secret: "moot_not-a-real-token" }) } });
});
/** A browser that has said this about notifications, with a push service of its own: the real one is not ours to call. */
const notifications = (permission: NotificationPermission) => (page: Page) => page.addInitScript((permission) => {
  Object.defineProperty(Notification, "permission", { get: () => permission });
  Notification.requestPermission = () => Promise.resolve(permission);
  let sub: object | null = null;
  const endpoint = "https://fcm.googleapis.com/fcm/send/test", keys = { p256dh: "BCUZZb_k_e_8-8Xi9mWseACqpr_6tt-GtmWAtRulOB-85dbqIXQpgCw-7KlvNDvTbRa8_h-V8nQI6KNOR9bTqWc", auth: "c2l4dGVlbiBieXRlcyBvaw" };
  const pushManager = { getSubscription: () => Promise.resolve(sub), subscribe: () => { sub = { endpoint, toJSON: () => ({ endpoint, keys }), unsubscribe: () => Promise.resolve(true) }; return Promise.resolve(sub); } };
  const worker = { pushManager };
  Object.defineProperty(navigator, "serviceWorker", { value: Object.assign(new EventTarget(), { ready: Promise.resolve(worker), register: () => Promise.resolve(worker), getRegistration: () => Promise.resolve(worker) }) });
}, permission);
const pushSwitch = (page: Page) => page.getByRole("switch", { disabled: false }).waitFor();
/** Presses what a row offers: a button, and on a phone an item of its menu. */
const rowAction = async (row: Locator, name: string) => {
  const button = row.getByRole("button", { name, exact: true });
  if (await button.isVisible()) return button.click();
  await row.getByRole("button", { name: "More about" }).click();
  await row.page().getByRole("menuitem", { name }).click();
};
/** The menu ⋯ of Tom, or what is in it. */
const aboutTom = (item?: string) => async (page: Page) => {
  await page.getByRole("button", { name: "More about Tom Becker" }).click();
  if (item) await page.getByRole("menuitem", { name: item }).click();
};

/** The box of a channel, or of the thread in the pane. */
const box = (page: Page, name: string | RegExp = /^Message /) => page.getByRole("textbox", { name });
const writes = (text: string) => async (page: Page) => { await box(page).fill(""); await box(page).pressSequentially(text); };
const completes = (text: string) => async (page: Page) => { await writes(text)(page); await page.getByRole("option").first().waitFor(); };
/** The thread in `#general` that has so many replies. */
const threadOf = (match: (message: Output<"message.list">["items"][number]) => boolean, last = "") => async (server: TestServer) => {
  const api = callerOf(server, MIA), { channels } = await api("client.boot", {}), channel = channels.find(({ name }) => name === "general")!.id;
  const { items } = await api("message.list", { channel, limit: 200 }), root = items.findLast(match);
  if (!root) throw new Error("the demo has no such thread");
  return `/c/${channel}/t/${root.id}${last}`;
};
const openPicker = async (page: Page) => {
  const message = page.getByRole("log").getByRole("article").last();
  await message.hover();
  const react = message.getByRole("button", { name: /^React to / });
  // A phone has no toolbar: there the picker is in the box.
  await ((await react.count()) > 0 ? react : page.getByRole("button", { name: "Add an emoji", exact: true })).click();
  await page.getByRole("option").first().waitFor();
};
const findEmoji = (text: string) => async (page: Page) => { await openPicker(page); await page.getByRole("combobox", { name: "Search emoji" }).fill(text); };

export const screens: Screen[] = [
  { id: "setup/empty", path: (server) => server.setupLink, server: "empty" },
  { id: "setup/errors", path: (server) => server.setupLink, server: "empty", reach: start },
  { id: "setup/no-token", path: "/setup", server: "empty" },
  {
    id: "setup/bad-token",
    path: "/setup#wrong",
    server: "empty",
    reach: async (page) => {
      for (const [name, text] of [["Workspace name", "Harbour Bikes"], ["Your name", "Mia Larsen"], ["Password", "ten or more"]] as const) {
        await page.getByRole("textbox", { name, exact: true }).fill(text);
      }
      await start(page);
      await page.getByRole("heading", { name: "This setup link doesn’t work" }).waitFor();
    },
    allow: [/404/],
  },
  { id: "signin/empty", path: "/login", as: "nobody" },
  {
    id: "signin/wrong-password",
    path: "/login",
    as: "nobody",
    reach: async (page) => { await wrongPassword(page); await page.getByText("don’t match").waitFor(); },
    allow: [/401/],
  },
  {
    id: "signin/limited",
    path: "/login",
    as: "nobody",
    env: { MOOT_TEST_LIMITS: "on" },
    reach: async (page) => {
      for (let left = 10; left > 0; left--) {
        const answer = page.waitForResponse("**/api/v1/auth.login");
        await wrongPassword(page);
        await answer;
      }
      await wrongPassword(page);
      await page.getByText("Too many tries.").waitFor();
    },
    allow: [/401/, /429/],
  },
  {
    id: "signin/signed-out",
    path: "/",
    reach: async (page) => {
      const tab = await page.context().newPage();
      await tab.goto("/");
      await tab.getByRole("button", { name: "Mia Larsen" }).click();
      await tab.getByRole("menuitem", { name: "Sign out" }).click();
      await page.getByText("You were signed out.").waitFor();
      await tab.close();
    },
  },
  { id: "invite/empty", path: inviteLink(), as: "nobody", allow: [/401/] },
  {
    id: "invite/handle-taken",
    path: inviteLink(),
    as: "nobody",
    reach: async (page) => {
      for (const [name, text] of [["Your name", "Tom Berger"], ["Handle", "tom"], ["Password", "ten or more"]] as const) {
        await page.getByRole("textbox", { name, exact: true }).fill(text);
      }
      await page.getByRole("button", { name: "Join" }).click();
      await page.getByText("That handle is taken.").waitFor();
    },
    allow: [/401/, /409/],
  },
  { id: "invite/ended", path: inviteLink(true), as: "nobody", allow: [/401/, /410/] },
  { id: "invite/signed-in", path: inviteLink() },
  { id: "reset/empty", path: resetLink(), as: "nobody" },
  {
    id: "reset/ended",
    path: resetLink(true),
    as: "nobody",
    reach: async (page) => {
      await page.getByRole("textbox", { name: "New password" }).fill("ten or more");
      await page.getByRole("button", { name: "Change password" }).click();
      await page.getByRole("heading", { name: "This link has ended" }).waitFor();
    },
    allow: [/404/, /410/],
  },
  { id: "home/default", path: "/" },
  { id: "home/loading", path: "/", busy: true, before: (page) => page.route("**/api/v1/client.boot", () => {}) },
  {
    id: "home/failed",
    path: "/",
    before: (page) => page.route("**/api/v1/client.boot", (route) => route.fulfill({ status: 500 })),
    reach: (page) => page.getByRole("button", { name: "Try again" }).waitFor(), // it asks twice, a second apart
    allow: [/500/],
  },
  {
    id: "home/first-day",
    path: "/",
    server: "empty",
    before: ownServer,
  },
  { id: "home/workspace-menu", path: "/", reach: (page) => page.getByRole("button", { name: "Harbour Bikes" }).click() },
  { id: "home/user-menu", path: "/", reach: (page) => page.getByRole("button", { name: "Mia Larsen", exact: true }).click() },
  { id: "home/member", path: "/", as: PRIYA },
  { id: "conversation/long", path: "/c/general" },
  { id: "conversation/first-message", path: "/c/general", reach: toStart },
  { id: "conversation/scrolled-up", path: "/c/general", reach: scrolledUp },
  { id: "conversation/odd-texts", path: "/c/general", reach: toMessage("The way to the trade fair in May") },
  { id: "conversation/unread", path: "/c/deploys", reach: (page) => page.getByRole("separator", { name: /New$/ }).waitFor() },
  { id: "conversation/code", path: "/c/website", reach: toMessage("This is how the stock gets on the page now") },
  { id: "conversation/private", path: "/c/money" },
  { id: "conversation/hover", path: "/c/general", reach: onMessage("Helmets, please.") },
  { id: "conversation/hover-joined", path: "/c/general", reach: onMessage("Number 5 is for Sam.") },
  { id: "conversation/message-menu", path: "/c/general", reach: messageMenu("And Lee has started on the window.") },
  { id: "conversation/message-menu-other", path: "/c/general", as: PRIYA, reach: messageMenu("Helmets, please.") },
  { id: "conversation/editing", path: "/c/general", reach: inMessageMenu("And Lee has started on the window.", "Edit") },
  { id: "conversation/delete", path: "/c/general", reach: inMessageMenu("And Lee has started on the window.", "Delete") },
  {
    id: "conversation/crash",
    path: "/c/general",
    before: (page) => page.route("**/api/v1/message.list", (route) => route.fulfill({ json: { items: 1 } })),
    allow: [/TypeError/, /The above error/, /is not a function/],
  },
  { id: "conversation/mentioned", path: "/c/website", reach: toMessage("is it 15 kilos with the child seat") },
  {
    id: "conversation/reactions",
    path: "/c/general",
    reach: async (page, server) => {
      const { items } = await callerOf(server, MIA)("message.list", { channel: "general", limit: 60 });
      await at(page, items.find(({ reactions }) => reactions.length === 12)!.text);
    },
  },
  {
    id: "conversation/thread-news",
    path: "/c/website",
    reach: async (page, server) => {
      const api = callerOf(server, TOM), mia = callerOf(server, MIA), { channels } = await api("client.boot", {}), channel = channels.find(({ name }) => name === "general")!.id;
      const { id: thread } = await mia("message.send", { channel, text: "Who has the keys of the cellar?" });
      await api("message.send", { channel, thread, text: "I do. They stay with me until Monday." });
      if (page.viewportSize()!.width < 700) await page.getByRole("button", { name: /^Back/ }).click();
      await page.getByRole("navigation").getByRole("link", { name: /^general/ }).click();
      await page.getByRole("button", { name: /^1 reply/ }).last().waitFor();
    },
  },
  { id: "conversation/pictures", path: "/c/workshop" },
  {
    id: "conversation/viewer",
    path: "/c/workshop",
    reach: async (page) => { await page.getByRole("log").getByRole("button", { name: /^Open / }).last().click(); await page.getByRole("dialog").getByRole("img").waitFor(); },
  },
  {
    id: "conversation/files-failed",
    path: "/c/workshop",
    before: (page) => page.route("**/files/**", (route) => route.fulfill({ status: 404 })),
    reach: (page) => page.getByText("Can’t show this file").first().waitFor(),
    allow: [/404/],
  },
  { id: "direct/one", path: directWith("tom") },
  { id: "direct/several", path: directWith("priya", "jonas") },
  { id: "direct/long-name", path: directWith("maximiliane-hohenberg") },
  { id: "direct/right-to-left", path: directWith("omar") },
  {
    id: "direct/deactivated",
    path: async (server) => {
      const { users, channels } = await callerOf(server, MIA)("client.boot", {}), noor = users.find(({ handle }) => handle === "noor")!.id;
      return `/c/${channels.find(({ kind, member_ids }) => kind === "dm" && member_ids?.includes(noor))!.id}`;
    },
  },
  { id: "direct/files", path: directWith("tom"), reach: (page) => page.locator("[data-slot=file-card]").first().scrollIntoViewIfNeeded() },
  { id: "conversation/empty", path: "/c/ideas" },
  { id: "conversation/long-name", path: "/c/customer-support-and-warranty-claims-europe-2026" },
  { id: "conversation/not-joined", path: "/c/photography" },
  { id: "conversation/archived", path: "/c/summer-fair-2025" },
  { id: "conversation/archived-member", path: "/c/summer-fair-2025", as: PRIYA },
  { id: "conversation/loading", path: "/c/general", busy: true, before: (page) => page.route("**/api/v1/message.list", () => {}) },
  {
    id: "conversation/failed",
    path: "/c/general",
    before: (page) => page.route("**/api/v1/message.list", (route) => route.fulfill({ status: 500 })),
    reach: (page) => page.getByRole("button", { name: "Try again" }).waitFor(), // it asks twice, a second apart
    allow: [/500/],
  },
  {
    id: "conversation/people",
    path: "/c/general",
    // On a phone the name is that button, and has the count in its own name.
    reach: async (page) => {
      await page.getByRole("main").getByRole("button", { name: "11 people" }).click();
      await page.getByRole("complementary", { name: "People in #general" }).getByRole("listitem").first().waitFor();
    },
  },
  { id: "conversation/channel-menu", path: "/c/website", reach: (page) => page.getByRole("main").getByRole("button", { name: "More", exact: true }).click() },
  {
    id: "conversation/sending",
    path: "/c/general",
    before: (page) => page.route("**/api/v1/message.send", () => {}),
    reach: async (page) => { await box(page).fill("Van is loaded."); await page.getByRole("button", { name: "Send", exact: true }).click(); await page.waitForTimeout(600); },
  },
  {
    id: "conversation/not-sent",
    path: "/c/general",
    before: (page) => page.route("**/api/v1/message.send", (route) => route.fulfill({ status: 500 })),
    reach: async (page) => { await box(page).fill("Van is loaded."); await page.getByRole("button", { name: "Send", exact: true }).click(); await page.getByText("Not sent.").waitFor(); },
    allow: [/500/],
  },
  { id: "conversation/thread-open", path: threadOf(({ reply_count }) => reply_count === 14) },
  { id: "conversation/thread-one", path: threadOf(({ reply_count, deleted_at }) => reply_count === 1 && deleted_at === null) },
  { id: "conversation/thread-empty", path: threadOf(({ reply_count, deleted_at, text }) => reply_count === 0 && deleted_at === null && text.length > 20 && text.length < 200) },
  {
    id: "conversation/thread-scrolled-up",
    path: threadOf(({ reply_count }) => reply_count === 14),
    reach: async (page) => { const replies = page.getByRole("log", { name: "Replies" }); await replies.waitFor(); await replies.evaluate((el) => { el.scrollTop = 0; }); },
  },
  { id: "conversation/thread-deleted", path: threadOf(({ deleted_at }) => deleted_at !== null) },
  {
    id: "conversation/thread-loading",
    path: threadOf(({ reply_count }) => reply_count === 14),
    busy: true,
    before: (page) => page.route("**/api/v1/message.list", (route) => ((route.request().postDataJSON() as { thread?: number }).thread ? undefined : route.continue())),
  },
  { id: "composer/text", path: "/c/general", reach: async (page) => { await box(page).fill("Tomorrow:\n\n- the front rack\n- lunch at **one**"); } },
  {
    id: "composer/too-long",
    path: "/c/general",
    // Pressed first, as a person does: then the box may grow, and it is no jump.
    reach: async (page) => { await box(page).click(); await box(page).fill("The rack is in. ".repeat(500) + "a"); await page.getByText("1 character too long").waitFor(); },
  },
  { id: "composer/at", path: "/c/general", reach: completes("@m") },
  { id: "composer/at-channel", path: "/c/general", reach: completes("@ch") },
  { id: "composer/hash", path: "/c/general", reach: completes("#w") },
  { id: "composer/emoji", path: "/c/general", reach: completes(":ta") },
  {
    id: "composer/files",
    path: "/c/general",
    // The browser says how far an upload is, and nothing can hold it half way but a slow line: the last one stays at its start.
    before: (page) => page.route("**/api/v1/files?*", (route) => {
      const { searchParams } = new URL(route.request().url()), name = searchParams.get("name");
      return name === "slow.pdf" ? undefined : name === "broken.zip" ? route.fulfill({ status: 500 }) : route.continue();
    }),
    reach: async (page) => {
      const file = (name: string, mimeType: string, size: number) => ({ name, mimeType, buffer: Buffer.alloc(size, "a") });
      await page.locator("input[type=file]").first().setInputFiles([file("frame-plan-of-the-long-cargo-bike.txt", "text/plain", 48_000), file("broken.zip", "application/zip", 230_000), file("slow.pdf", "application/pdf", 1_400_000)]);
      await page.getByText("Upload failed.").waitFor();
    },
    allow: [/500/],
  },
  {
    id: "composer/drop",
    path: "/c/general",
    reach: async (page) => {
      await page.getByRole("log").evaluate((el) => {
        const data = new DataTransfer();
        data.items.add(new File(["a"], "plan.txt"));
        el.dispatchEvent(new DragEvent("dragenter", { dataTransfer: data, bubbles: true, cancelable: true }));
      });
      await page.getByText("Drop files to add them to #general").waitFor();
    },
  },
  { id: "emoji/open", path: "/c/general", reach: openPicker },
  { id: "emoji/found", path: "/c/general", reach: findEmoji("heart") },
  { id: "emoji/none", path: "/c/general", reach: findEmoji("zzzz") },
  { id: "channel-new/empty", path: "/", reach: newChannel },
  {
    id: "channel-new/taken",
    path: "/",
    reach: async (page) => {
      await newChannel(page);
      await page.getByRole("textbox", { name: "Name" }).fill("website");
      await page.getByRole("button", { name: "Create channel" }).click();
      await page.getByText("There is already a channel called #website.").waitFor();
    },
    allow: [/409/],
  },
  { id: "channel-edit/default", path: "/c/general", reach: inMenu("Edit channel") },
  { id: "channel-leave/undo", path: "/c/random", reach: async (page) => { await inMenu("Leave channel")(page); await page.getByText("You left #random.").waitFor(); } },
  { id: "channel-archive/confirm", path: "/c/website", reach: inMenu("Archive channel") },
  { id: "channel-new/private", path: "/", reach: async (page) => { await newChannel(page); await page.getByRole("switch", { name: "Private" }).click(); } },
  { id: "channel-add-people/picked", path: "/c/money", reach: async (page) => { await inMenu("Add people")(page); await pickPeople(page, "priya", "workshop"); } },
  { id: "channel-add-people/everyone", path: "/c/random", reach: async (page) => { await inMenu("Add people")(page); await page.getByText("Everyone is already in #random.").waitFor(); } },
  { id: "channel-leave/confirm", path: "/c/money", reach: inMenu("Leave channel") },
  { id: "message-new/empty", path: "/", reach: newMessage },
  { id: "message-new/picked", path: "/", reach: async (page) => { await newMessage(page); await pickPeople(page, "priya", "jonas"); } },
  {
    id: "conversation/people-menu",
    path: "/c/website/people",
    reach: async (page) => {
      const row = page.getByRole("complementary").getByRole("listitem").filter({ hasText: "Priya Nair" });
      await row.hover();
      await row.getByRole("button", { name: "More for Priya Nair" }).click();
    },
  },
  { id: "conversation/notify-menu", path: "/c/website", reach: (page) => page.getByRole("main").getByRole("button", { name: "Notifications" }).click() },
  { id: "conversation/back-count", path: "/c/website" },
  { id: "conversation/reconnecting", path: "/c/general", busy: true, reach: gone(4, "Reconnecting…"), allow: [/WebSocket|ERR_/] },
  { id: "conversation/unreachable", path: "/c/general", busy: true, reach: gone(31, "Can’t reach moot."), allow: [/WebSocket|ERR_/] },
  {
    id: "conversation/updated",
    path: "/c/general",
    before: (page) => page.route("**/api/v1/client.boot", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), version: "0.0.1" } });
    }),
    reach: (page) => page.getByText("moot was updated.").waitFor(),
  },
  { id: "profile/other", path: profileOf("priya") },
  { id: "profile/me", path: profileOf("mia") },
  { id: "profile/long-name", path: profileOf("maximiliane-hohenberg") },
  { id: "profile/bot", path: profileOf("workshop-bot") },
  { id: "profile/deactivated", path: profileOf("noor") },
  { id: "search/empty", path: "/search" },
  { id: "search/results", path: "/search?q=frame", reach: found },
  {
    id: "search/filtered",
    path: async (server) => `/search?q=frame&from=${(await callerOf(server, MIA)("client.boot", {})).users.find(({ handle }) => handle === "tom")!.id}&since=30`,
    reach: found,
  },
  { id: "search/filter-open", path: "/search?q=frame", reach: async (page) => { await found(page); await page.getByRole("button", { name: "From: anyone" }).click(); } },
  { id: "search/none", path: "/search?q=zzz&since=7", reach: (page) => page.getByRole("button", { name: "Search everywhere" }).waitFor() },
  { id: "search/loading", path: "/search?q=frame", busy: true, before: (page) => page.route("**/api/v1/search.messages", () => {}) },
  {
    id: "search/failed",
    path: "/search?q=frame",
    before: (page) => page.route("**/api/v1/search.messages", (route) => route.fulfill({ status: 500 })),
    reach: (page) => page.getByRole("button", { name: "Try again" }).waitFor(),
    allow: [/500/],
  },
  { id: "palette/empty", path: "/", reach: openPalette() },
  { id: "palette/typed", path: "/", reach: openPalette("ma") },
  { id: "palette/none", path: "/", reach: openPalette("zzz") },
  { id: "shortcuts/default", path: "/", reach: (page) => page.keyboard.press("ControlOrMeta+/") },
  { id: "invite-people/empty", path: "/", reach: invitePeople },
  { id: "invite-people/created", path: "/", env: { MOOT_URL: "https://chat.example.com" }, before: sameLink, reach: createLink },
  { id: "invite-people/local", path: "/", before: sameLink, reach: createLink },
  { id: "channels/default", path: "/channels" },
  { id: "channels/archived", path: "/channels", reach: (page) => page.getByRole("checkbox", { name: "Show archived" }).click() },
  { id: "channels/none", path: "/channels", reach: (page) => page.getByRole("textbox", { name: "Find a channel" }).fill("zzz") },
  { id: "channels/loading", path: "/channels", busy: true, before: (page) => page.route("**/api/v1/channel.list", () => {}) },
  { id: "settings/list", path: "/settings" },
  { id: "settings/profile", path: "/settings/profile" },
  {
    id: "settings/profile-taken",
    path: "/settings/profile",
    reach: async (page) => {
      await page.getByRole("textbox", { name: "Handle" }).fill("tom");
      await page.getByRole("button", { name: "Save changes" }).click();
      await page.getByText("That handle is taken.").waitFor();
    },
    allow: [/409/],
  },
  {
    id: "settings/profile-saved",
    path: "/settings/profile",
    reach: async (page) => {
      await page.getByRole("textbox", { name: "Name" }).fill("Mia Larsen-Holm");
      await page.getByRole("button", { name: "Save changes" }).click();
      await page.getByText("Saved.").waitFor();
    },
  },
  { id: "settings/notifications", path: "/settings/notifications", before: notifications("default"), reach: pushSwitch },
  {
    id: "settings/notifications-on",
    path: "/settings/notifications",
    before: notifications("granted"),
    reach: async (page) => { await pushSwitch(page); await page.getByRole("switch").click(); await page.getByRole("switch", { checked: true }).waitFor(); },
  },
  { id: "settings/notifications-blocked", path: "/settings/notifications", before: notifications("denied"), reach: (page) => page.getByText("Your browser blocks").waitFor() },
  {
    id: "settings/notifications-http",
    path: (server) => Promise.resolve(`${server.lanUrl}/settings/notifications`),
    before: async (page, server) => { // the cookie of 127.0.0.1 is not for this name
      const cookies = await page.context().cookies(server.url);
      await page.context().addCookies(cookies.map(({ name, value }) => ({ name, value, url: server.lanUrl })));
    },
    reach: (page) => page.getByText("Needs HTTPS.").waitFor(),
  },
  { id: "settings/sessions", path: "/settings/sessions" },
  {
    id: "settings/sessions-wrong",
    path: "/settings/sessions",
    reach: async (page) => {
      await page.getByRole("textbox", { name: "Current password" }).fill("not the right one");
      await page.getByRole("textbox", { name: "New password" }).fill("ten or more");
      await page.getByRole("button", { name: "Change password" }).click();
      await page.getByText("not your current password").waitFor();
    },
    allow: [/400/],
  },
  { id: "settings/people", path: "/settings/people" },
  { id: "settings/people-member", path: "/settings/people", as: PRIYA },
  { id: "settings/people-menu", path: "/settings/people", reach: aboutTom() },
  { id: "settings/people-deactivate", path: "/settings/people", reach: aboutTom("Deactivate") },
  { id: "settings/people-reset", path: "/settings/people", before: sameSecret("user.reset_link"), reach: aboutTom("Password reset link") },
  { id: "settings/tokens", path: "/settings/tokens" },
  { id: "settings/tokens-empty", path: "/settings/tokens", as: PRIYA },
  {
    id: "settings/token-created",
    path: "/settings/tokens",
    before: sameSecret("token.create"),
    reach: async (page) => {
      await page.getByRole("button", { name: "New token" }).click();
      await page.getByRole("textbox", { name: "Name" }).fill("laptop");
      await page.getByRole("button", { name: "Create token" }).click();
      await page.getByRole("group", { name: "Access token" }).waitFor();
      // The address of the server has a port that is another one each time.
      await page.getByRole("dialog").locator("code").evaluateAll((all) => { for (const code of all) { code.textContent = code.textContent.replace(location.origin, "http://localhost:8484"); if (code.hasAttribute("title")) code.setAttribute("title", code.textContent); } });
    },
  },
  { id: "settings/token-revoke", path: "/settings/tokens", reach: async (page) => { await rowAction(page.getByRole("list", { name: "Access tokens" }).getByRole("listitem").first(), "Revoke"); } },
  { id: "settings/bots", path: "/settings/bots" },
  { id: "settings/bots-empty", path: "/settings/bots", server: "empty", before: ownServer },
  { id: "settings/bot-new", path: "/settings/bots", reach: (page) => page.getByRole("button", { name: "New bot" }).click() },
  { id: "settings/webhooks", path: "/settings/webhooks" },
  { id: "settings/webhooks-empty", path: "/settings/webhooks", server: "empty", before: ownServer },
  { id: "settings/webhook-incoming", path: "/settings/webhooks", reach: (page) => page.getByRole("button", { name: "New incoming webhook" }).click() },
  { id: "settings/webhook-outgoing", path: "/settings/webhooks", reach: (page) => page.getByRole("button", { name: "New outgoing webhook" }).click() },
  {
    id: "settings/webhook-created",
    path: "/settings/webhooks",
    before: sameSecret("webhook.create"),
    reach: async (page) => {
      await page.getByRole("button", { name: "New incoming webhook" }).click();
      await page.getByRole("textbox", { name: "Name" }).fill("Deploys");
      await page.getByRole("combobox", { name: "Channel" }).fill("deploys");
      await page.getByRole("combobox", { name: "Channel" }).press("Enter");
      await page.getByRole("button", { name: "Create webhook" }).click();
      await page.getByRole("group", { name: "Address" }).waitFor();
    },
  },
  { id: "settings/invites", path: "/settings/invites" },
  { id: "settings/invites-member", path: "/settings/invites", as: PRIYA },
  { id: "settings/invites-empty", path: "/settings/invites", server: "empty", before: ownServer },
  { id: "settings/workspace", path: "/settings/workspace" },
  { id: "not-found/conversation", path: "/c/99999" },
  { id: "not-found/page", path: "/nothing/here" },
  { id: "no-ui/page", path: "/", server: "no-ui" },
  { id: "kit/foundations", path: "/kit/foundations" },
  {
    id: "kit/controls",
    path: "/kit/controls",
    busy: true,
    reach: async (page) => {
      await page.getByRole("listitem").filter({ hasText: "Copying failed" }).locator("code").click({ clickCount: 3 }); // selects it, as the field does
      await page.getByRole("combobox", { name: "Role for new people" }).click();
    },
  },
  { id: "kit/lists", path: "/kit/lists", busy: true },
  { id: "kit/messages", path: "/kit/messages" },
  {
    id: "kit/overlays",
    path: "/kit/overlays",
    busy: true,
    reach: async (page) => {
      const people = page.getByRole("combobox", { name: "People to add" });
      await people.evaluate((field) => field.scrollIntoView({ block: "center" })); // so that there is room for the list below it
      await people.fill("m");
    },
  },
  {
    id: "kit/dialog",
    path: "/kit/dialogs",
    reach: async (page) => {
      await page.getByRole("button", { name: "New channel" }).click();
      await page.getByRole("button", { name: "Create channel" }).click();
    },
  },
  { id: "kit/confirm", path: "/kit/dialogs", reach: (page) => page.getByRole("button", { name: "Delete message" }).click() },
];

/** Also scanned, without a picture, at every width where the layout changes. Counts from the day the screen is in the list. */
export const SWEPT = ["signin/empty", "conversation/long", "conversation/thread-open", "search/results", "settings/profile"];
/** Also photographed at 900 × 900, where the right pane lies over the conversation. */
export const IN_BETWEEN = ["conversation/long", "conversation/thread-open", "conversation/people"];
