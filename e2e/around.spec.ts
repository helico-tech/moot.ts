import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { MIA, Person, PRIYA, TOM } from "./person";

// Everything around a conversation: the sidebar, people, direct messages, the palette, the keys and the connection (ui.md, 5.2, 5.8 to 5.14 and 7).

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const chat = (page: Page, name: string) => page.getByRole("main", { name, exact: true });
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Channels and direct messages" });
const direct = (page: Page) => sidebar(page).getByRole("group", { name: "Direct messages" });
const row = (page: Page, name: string) => sidebar(page).getByRole("link", { name, exact: true });
const palette = (page: Page) => page.getByRole("dialog", { name: "Jump to or search" });
const options = (page: Page) => palette(page).getByRole("option");
const pick = async (page: Page, typed: string) => {
  const field = page.getByRole("dialog").getByRole("combobox");
  await field.pressSequentially(typed);
  await field.press("Enter");
};
const inMenu = async (page: Page, item: string) => {
  await page.getByRole("main").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
};
const icon = (page: Page) => page.locator("link[rel=icon]");

test("E1-08 a private channel: added to it, taken out of it, and nobody else learns of it", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), cara = await server.join("cara", "Cara Lindt");
  const page = await mia.open("/"), his = await ben.open("/"), hers = await cara.open("/channels");
  for (const one of [mia, ben]) one.expectErrors(/404.*channel\.members/); // the open list of people is read once more by who has just left
  await sidebar(page).getByRole("button", { name: "New channel" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("money");
  await page.getByRole("switch", { name: "Private" }).click();
  await button(page, "Create channel").click();
  await expect(chat(page, "#money")).toBeVisible();
  await expect(row(his, "money")).toHaveCount(0);

  await inMenu(page, "Add people");
  await expect(page.getByRole("dialog").getByRole("combobox")).toBeFocused();
  await button(page, "Add").click();
  await expect(page.getByRole("dialog").getByRole("combobox")).toHaveAccessibleDescription("Pick at least one person.");
  await pick(page, "@be");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await row(his, "money").click();
  await expect(chat(his, "#money")).toBeVisible();

  // Ben made nothing and is no admin: he takes nobody out.
  await button(his, "2 people").click();
  await expect(his.getByRole("complementary").getByRole("list", { name: "People" }).getByRole("listitem")).toHaveCount(2);
  await expect(his.getByRole("button", { name: /^More for/ })).toHaveCount(0);
  await expect(hers.getByRole("main").getByRole("link", { name: "money" })).toHaveCount(0);
  await hers.keyboard.press("ControlOrMeta+k");
  await palette(hers).getByRole("combobox").fill("money");
  await expect(options(hers)).toHaveText(["Search messages for “money”"].map((text) => new RegExp(`^${text}`)));

  await button(page, "2 people").click();
  await page.getByRole("listitem").filter({ hasText: "Ben Okafor" }).hover();
  await page.getByRole("button", { name: "More for Ben Okafor" }).click();
  await page.getByRole("menuitem", { name: "Remove from channel" }).click();
  const sure = page.getByRole("alertdialog", { name: "Remove Ben Okafor from #money?" });
  await expect(sure).toContainText("They can come back only when someone adds them.");
  await sure.getByRole("button", { name: "Remove" }).click();
  await expect(his.getByText("You’re no longer in #money.")).toBeVisible();
  await expect(chat(his, "#general")).toBeVisible();
  await expect(row(his, "money")).toHaveCount(0);
  await expect(button(page, "1 person")).toBeVisible();

  // The last one leaves, and is asked first.
  await page.keyboard.press("Escape");
  await inMenu(page, "Leave channel");
  await expect(page.getByRole("alertdialog", { name: "Leave #money?" })).toContainText("You can come back only when someone adds you.");
  await button(page, "Leave").click();
  await expect(chat(page, "#general")).toBeVisible();
  await expect(page.getByText("You left #money.")).toBeVisible();
  await expect(button(page, "Undo")).toHaveCount(0);
  await expect(row(page, "money")).toHaveCount(0);
});

test("E2-04 a direct message is one conversation, however one comes to it @webkit", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), cara = await server.join("cara", "Cara Lindt");
  const page = await mia.open("/c/general"), his = await ben.open("/"), hers = await cara.open("/");
  await button(page, "3 people").click();
  await page.getByRole("complementary").getByRole("link", { name: /Ben Okafor/ }).click();
  const profile = page.getByRole("complementary", { name: "Profile in #general" });
  await expect(profile).toContainText("@ben·Active");
  await profile.getByRole("button", { name: "Message" }).click();
  await expect(chat(page, "Ben Okafor")).toBeVisible();
  const address = page.url(), id = Number(new URL(address).pathname.split("/")[2]);
  await expect(direct(page).getByRole("link")).toHaveCount(1);
  await expect(direct(his).getByRole("link")).toHaveCount(0); // nobody has said anything
  await mia.api("message.send", { channel: id, text: "Hello Ben" });
  await expect(row(his, "Mia Larsen, 1 new for you, active")).toBeVisible();
  await expect(his).toHaveTitle("(1) #general · Test");
  await expect(icon(his)).toHaveAttribute("href", "/favicon-dot.svg");
  await expect(direct(hers).getByRole("link")).toHaveCount(0);

  // The same one again, from the keyboard: one person, and Enter twice.
  await page.goto("/c/general");
  await expect(chat(page, "#general")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+k");
  await expect(page.getByRole("dialog", { name: "New message" })).toBeVisible();
  await pick(page, "ben");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(address);
  // Two people are another one.
  await direct(page).getByRole("button", { name: "New message" }).click();
  await pick(page, "ben");
  await pick(page, "cara");
  await button(page, "Open").click();
  await expect(chat(page, "Ben Okafor, Cara Lindt")).toBeVisible();
  await expect(direct(page).getByRole("link")).toHaveCount(2);
});

test("E2-07 what is quiet shows neither bold nor a pill, in every tab", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  const { id } = await mia.api("channel.create", { name: "plans" });
  await ben.api("channel.join", { channel: id });
  const page = await ben.open("/c/general"), tab = await ben.open("/c/general"), send = (text: string) => mia.api("message.send", { channel: id, text });
  await send("Something new");
  await expect(row(page, "plans, unread")).toBeVisible();
  await expect(page).toHaveTitle("#general · Test");
  await send("@ben look");
  for (const where of [page, tab]) {
    await expect(row(where, "plans, 1 new for you")).toBeVisible();
    await expect(where).toHaveTitle("(1) #general · Test");
  }
  await ben.api("channel.set_notify", { channel: id, notify: "none" });
  for (const where of [page, tab]) {
    await expect(row(where, "plans, quiet")).toBeVisible();
    await expect(where).toHaveTitle("#general · Test");
    await expect(icon(where)).toHaveAttribute("href", "/favicon.svg");
  }
  await send("@ben and again");
  await ben.api("channel.set_notify", { channel: id, notify: "mentions" });
  for (const where of [page, tab]) await expect(row(where, "plans, 2 new for you")).toBeVisible();
});

test("E2-06 somebody goes away, and comes back", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), page = await mia.open("/c/general");
  const his = await ben.open("/");
  await button(page, "2 people").click();
  const him = page.getByRole("complementary").getByRole("listitem").filter({ hasText: "Ben Okafor" });
  await expect(him).toContainText("Active");
  await his.close();
  await expect(him).toContainText("Away", { timeout: 15_000 }); // the server waits 10 s, for who only reloads
  await ben.open("/");
  await expect(him).toContainText("Active");
});

test.describe("with the demo team", () => {
  test.use({ serve: { kind: "team" } });
  let mia: Person, priya: Person, tom: Person;
  test.beforeEach(({ browser, server }) => { [mia, priya, tom] = [new Person(browser, server, MIA), new Person(browser, server, PRIYA), new Person(browser, server, TOM)]; });
  test.afterEach(async () => {
    for (const { handle, watch } of [mia, priya, tom]) expect(watch.take(), `what went wrong in the browser of ${handle}`).toEqual([]);
    for (const person of [mia, priya, tom]) await person.close();
  });

  test("the sidebar says what is new, and to whom", async () => {
    const page = await mia.open("/c/ideas");
    await expect(row(page, "deploys, unread")).toBeVisible();
    await expect(row(page, "website, 1 new for you")).toBeVisible();
    await expect(row(page, "random, quiet")).toBeVisible();
    await expect(row(page, "Tom Becker, 1 new for you, active")).toBeVisible();
    await expect(sidebar(page).getByRole("link", { name: "summer-fair-2025" })).toHaveCount(0);
    await expect(direct(page).getByRole("link", { name: /Priya Nair/ })).toHaveAccessibleName(/Jonas Weber/);
    await expect(page).toHaveTitle("(2) #ideas · Harbour Bikes");
    await page.goto("/channels");
    await expect(page).toHaveTitle("Channels · Harbour Bikes");
    // On a phone the arrow back has them.
    const phone = await mia.open("/c/website", { size: "phone" });
    await expect(phone.getByRole("button", { name: /^Back to your conversations, 1 new for you$/ })).toBeVisible();
  });

  test("the sidebar is one stop for Tab, and the arrows move in it", async () => {
    const page = await mia.open("/c/general"), focused = page.locator(":focus");
    await row(page, "general").focus();
    await page.keyboard.press("ArrowDown");
    await expect(focused).toHaveAccessibleName("ideas");
    await page.keyboard.press("End");
    await expect(focused).toHaveAccessibleName("Invite people");
    await page.keyboard.press("Home");
    await expect(focused).toHaveAccessibleName(/^customer-support/);
    await button(page, "Jump to or search").focus();
    for (let i = 0; i < 2; i++) await page.keyboard.press("Tab"); // the + of the channels, and then the rows
    await expect(focused).toHaveAccessibleName("general");
  });

  test("a profile says who somebody is, and leads to them", async () => {
    const page = await mia.open("/c/general/people"), pane = page.getByRole("complementary"), people = pane.getByRole("list", { name: "People" });
    await people.getByRole("link", { name: /Priya Nair/ }).click();
    await expect(pane.getByRole("heading", { name: "Priya Nair" })).toBeVisible();
    await expect(pane).toContainText("At the workshop");
    await button(page, "Back to people").click();
    await people.getByRole("link", { name: /Workshop bot/ }).click();
    await expect(pane).toContainText("@workshop-botBot");
    await expect(pane).not.toContainText("Away");
    await page.goBack();
    await people.getByRole("link", { name: /Mia Larsen/ }).click();
    await button(page, "Edit profile").click();
    await expect(page).toHaveURL("/settings/profile");
    const { users } = await mia.api("client.boot", {}), noor = users.find(({ handle }) => handle === "noor")!;
    await page.goto(`/c/general/u/${noor.id}`);
    await expect(pane).toContainText("Deactivated");
    await expect(pane.getByRole("button", { name: "Message" })).toHaveCount(0);
    await page.goto("/c/general/u/99999");
    await expect(pane.getByRole("heading", { name: "That person doesn’t exist." })).toBeVisible();
    await button(page, "Close").click();
    await expect(page).toHaveURL(/\/c\/\d+$/);
  });

  test("everyone is in #random already, and a bot in a private channel is spoken of", async () => {
    const page = await mia.open("/c/random"), dialog = page.getByRole("dialog");
    await inMenu(page, "Add people");
    await expect(dialog).toContainText("Everyone is already in #random.");
    await dialog.getByRole("button", { name: "Invite people" }).click();
    await expect(page.getByRole("dialog", { name: "Invite people" })).toBeVisible();
    await button(page, "Cancel").click();
    await page.goto("/c/money");
    await inMenu(page, "Add people");
    await pick(page, "workshop");
    await expect(dialog).toContainText("Admins can read what a bot can read.");
    await dialog.getByRole("button", { name: "Remove Workshop bot" }).click();
    await expect(dialog).not.toContainText("Admins can read");
  });

  test("the palette finds channels, people and actions @webkit", async () => {
    const page = await mia.open("/c/general"), field = palette(page).getByRole("combobox"), groups = palette(page).getByRole("group");
    await expect(chat(page, "#general")).toBeVisible();
    await button(page, "Jump to or search").click();
    await expect(field).toBeFocused();
    for (const name of ["Unread", "Recent", "Actions"]) await expect(groups.filter({ hasText: name }).first()).toBeVisible();
    await expect(options(page).first()).toHaveText("deploys");
    await field.fill("ma");
    await expect(options(page).first()).toHaveText(/Maximiliane von/);
    await field.fill("web");
    await field.press("Enter");
    await expect(chat(page, "#website")).toBeVisible();
    await expect(palette(page)).toHaveCount(0);

    // A person, by the handle. And one that she is not in.
    await page.keyboard.press("ControlOrMeta+k");
    await field.fill("@tom");
    await field.press("Enter");
    await expect(chat(page, "Tom Becker")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await field.fill("#photo");
    await field.press("Enter");
    await expect(chat(page, "#photography")).toBeVisible();

    await page.keyboard.press("ControlOrMeta+k");
    await field.fill("dark");
    await field.press("Enter");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.keyboard.press("ControlOrMeta+k");
    await field.fill("zzz");
    await expect(options(page)).toHaveCount(1);
    await field.press("Enter");
    await expect(page).toHaveURL("/search?q=zzz");
  });

  test("E1-17 all of it with the keyboard alone", async () => {
    const page = await mia.open("/c/general"), box = page.getByRole("main").getByRole("textbox"), dialog = page.getByRole("dialog");
    await expect(box).toBeFocused();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(box).toBeFocused();
    // A dialog that the palette opens goes back there too.
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page).getByRole("combobox")).toBeFocused();
    await page.keyboard.type("new chan");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "New channel" })).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(box).toBeFocused();
    await page.keyboard.press("ControlOrMeta+/");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText("Reply in thread");
    await page.keyboard.press("Escape");
    await expect(box).toBeFocused();

    await page.keyboard.press("Alt+ArrowDown");
    await expect(chat(page, "#ideas")).toBeVisible();
    await page.keyboard.press("Alt+ArrowUp");
    await expect(chat(page, "#general")).toBeVisible();
    await page.keyboard.press("Alt+Shift+ArrowDown");
    await expect(chat(page, "#website")).toBeVisible();
    await page.keyboard.press("Alt+Shift+ArrowUp");
    await expect(chat(page, "#deploys")).toBeVisible();

    // The parts of the window, round and back.
    await expect(box).toBeFocused();
    await page.keyboard.press("F6");
    await expect(sidebar(page).getByRole("link", { name: /^deploys/ })).toBeFocused();
    await page.keyboard.press("F6");
    await expect(page.getByRole("log").locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Shift+F6");
    await page.keyboard.press("Shift+F6");
    await expect(box).toBeFocused();

    // The way past the sidebar.
    await page.goto("/c/general");
    await expect(chat(page, "#general")).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    const skip = button(page, "Skip to the conversation");
    await skip.focus();
    await expect(skip).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(box).toBeFocused();
  });

  test("on a phone the palette is a page", async () => {
    const page = await mia.open("/", { size: "phone" });
    await button(page, "Jump to or search").click();
    expect(await palette(page).boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    await button(page, "Back").click();
    await expect(palette(page)).toHaveCount(0);
    await button(page, "Jump to or search").click();
    await palette(page).getByRole("combobox").fill("ideas");
    await options(page).first().click();
    await expect(chat(page, "#ideas")).toBeVisible();
  });
});

test("a connection that is lost says so, and a new version offers itself", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/kit/lists");
  mia.expectErrors(/WebSocket|ERR_CONNECTION/i);
  await page.goto("/c/general");
  await expect(chat(page, "#general")).toBeVisible();
  const height = async () => (await page.getByRole("main").getByRole("textbox").boundingBox())!.y, before = await height();
  await server.stop();
  await expect(page.getByText("Reconnecting…")).toBeVisible();
  await expect(page.getByText("Connection lost")).toBeAttached();
  expect(await height(), "it moves nothing that one writes in").toBe(before);
  await server.start();
  await expect(page.getByText("Reconnecting…")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText("Connected", { exact: true })).toBeAttached();
  await expect(page.getByText("moot was updated.")).toHaveCount(0);

  await page.route("**/api/v1/client.boot", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), version: "0.0.1" } });
  });
  await page.goto("/c/general");
  await expect(page.getByText("moot was updated.")).toBeVisible();
  await page.unroute("**/api/v1/client.boot");
  await button(page, "Reload").click();
  await expect(page.getByText("moot was updated.")).toHaveCount(0);
});
