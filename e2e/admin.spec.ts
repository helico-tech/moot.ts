import type { Page } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "./fixtures";
import { MIA, OWNER, Person, TOM } from "./person";

// What an admin does (ui.md, 5.13; docs/design/testing.md, section 4.4, E5-02 to E5-04 and E4-02 to E4-04).

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const main = (page: Page, name: string) => page.getByRole("main", { name });
const people = (page: Page) => page.getByRole("list", { name: "People" }).getByRole("listitem");
/** What the menu ⋯ of somebody has. */
const inMenu = async (page: Page, about: string, item: string) => {
  await button(page, `More about ${about}`).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};

test("E5-02 a role comes and goes, and the pages for admins with it", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), cara = await server.join("cara", "Cara Lind");
  const page = await mia.open("/settings/people"), his = await ben.open("/settings/invites"), nav = his.getByRole("navigation", { name: "Settings" });
  await expect(nav.getByRole("link", { name: "Bots" })).toHaveCount(0);
  await inMenu(page, "Ben Okafor", "Make admin");
  await expect(people(page).filter({ hasText: "Ben Okafor" })).toContainText("Admin");
  await nav.getByRole("link", { name: "Bots" }).click();
  await expect(main(his, "Bots").getByRole("heading", { name: "No bots yet" })).toBeVisible();

  await inMenu(page, "Ben Okafor", "Make member");
  await expect(his.getByRole("heading", { name: "This page doesn’t exist" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Bots" })).toHaveCount(0);

  const hers = await cara.open("/settings/webhooks");
  await expect(hers.getByRole("heading", { name: "This page doesn’t exist" })).toBeVisible();
  await hers.goto("/settings/people");
  await expect(people(hers)).toHaveCount(3);
  await expect(hers.getByRole("button", { name: /^More about/ })).toHaveCount(0);
  await expect(mia.api("user.set_role", { user: "mia", role: "member" })).rejects.toThrow("Make someone else an owner first.");
});

test("E5-03 a deactivated person is out at once, and can come back", async ({ server, page: stranger, expectErrors }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  expectErrors(/403/);
  ben.expectErrors(/401/);
  await ben.api("message.send", { channel: "general", text: "I was here" });
  const [one, two] = [await ben.open("/c/general"), await ben.open("/settings/profile")], page = await mia.open("/settings/people");
  await expect(field(two, "Name")).toBeVisible();
  await expect(main(one, "#general")).toBeVisible();
  await inMenu(page, "Ben Okafor", "Deactivate");
  const asks = page.getByRole("alertdialog", { name: "Deactivate Ben Okafor?" });
  await expect(asks).toHaveAccessibleDescription(/^They are signed out everywhere/);
  await asks.getByRole("button", { name: "Deactivate" }).click();
  for (const his of [one, two]) {
    await expect(his).toHaveURL("/login");
    await expect(his.getByText("This account is deactivated. Ask an admin.")).toBeVisible();
  }
  const signIn = async () => {
    await field(stranger, "Handle").fill("ben");
    await field(stranger, "Password").fill(OWNER.password);
    await button(stranger, "Sign in").click();
  };
  await stranger.goto("/login");
  await signIn();
  await expect(stranger.getByText("This account is deactivated. Ask an admin.")).toBeVisible();
  expect((await mia.api("message.list", { channel: "general" })).items.map(({ text }) => text)).toContain("I was here");

  const gone = page.getByRole("list", { name: "Deactivated" }).getByRole("listitem");
  await expect(gone).toContainText("Ben Okafor");
  await gone.getByRole("button", { name: "Reactivate" }).click();
  await expect(people(page)).toHaveCount(2);
  await signIn();
  await expect(main(stranger, "#general")).toBeVisible();
});

test("E5-04 a reset link sets a new password, once", async ({ server, page: stranger, expectErrors }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  const his = await ben.open("/c/general"), page = await mia.open("/settings/people");
  await expect(main(his, "#general")).toBeVisible();
  await inMenu(page, "Ben Okafor", "Password reset link");
  const dialog = page.getByRole("dialog", { name: "Password reset link" });
  const link = (await dialog.getByRole("group", { name: "Reset link" }).locator("code").textContent())!;
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);

  expectErrors(/404/, /410/, /400/);
  const password = field(stranger, "New password"), change = () => button(stranger, "Change password").click();
  await stranger.goto(link);
  await expect(stranger).toHaveURL(`${server.url}/reset`); // without the token
  await expect(password).toBeFocused();
  await password.fill("short");
  await change();
  await expect(password).toHaveAccessibleDescription("Use at least 10 characters.");
  await password.fill("a new password");
  await change();
  await expect(stranger).toHaveURL("/login");
  await expect(stranger.getByText("Your password is changed. Sign in with the new one.")).toBeVisible();
  await expect(field(stranger, "Handle")).toHaveValue("ben");
  await expect(his).toHaveURL("/login");
  await field(stranger, "Password").fill("a new password");
  await stranger.keyboard.press("Enter");
  await expect(main(stranger, "#general")).toBeVisible();

  await stranger.goto(link);
  await password.fill("one more password");
  await change();
  await expect(stranger.getByRole("heading", { name: "This link has ended" })).toBeVisible();
  await expect(stranger.getByText("Ask an admin for a new one.")).toBeVisible();
  await expect(password).toHaveCount(0);
});

test("E4-02 a bot is made with its first token, and changed", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/settings/bots");
  await button(page, "New bot").click();
  await field(page, "Name").fill("Deploy bot");
  await expect(field(page, "Handle")).toHaveValue("deploy-bot");
  await button(page, "Create bot").click();
  const token = (await page.getByRole("dialog").getByRole("group", { name: "Access token" }).locator("code").textContent())!;
  await button(page, "Done").click();
  const post = (op: string, input: object) => fetch(`${server.url}/api/v1/${op}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(input) });
  expect((await post("channel.join", { channel: "general" })).status).toBe(200);
  expect((await post("message.send", { channel: "general", text: "Build 212 passed" })).status).toBe(200);
  const reader = await mia.open("/c/general");
  await expect(reader.getByRole("article", { name: /^Deploy bot/ })).toContainText("Bot");

  const card = page.getByRole("list", { name: "Bots", exact: true }).locator("> li").filter({ hasText: "@deploy-bot" }), tokens = page.getByRole("list", { name: "Tokens of Deploy bot" }).getByRole("listitem");
  await expect(tokens).toHaveCount(1);
  await card.getByRole("button", { name: "New token" }).click();
  await field(page, "Name").fill("staging");
  await button(page, "Create token").click();
  await button(page, "Done").click();
  await expect(tokens).toHaveCount(2);
  await tokens.filter({ hasText: "First token" }).getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
  await expect(tokens).toHaveCount(1);
  expect((await post("client.boot", {})).status).toBe(401);

  await inMenu(page, "Deploy bot", "Edit");
  await field(page, "Name").fill("Release bot");
  await button(page, "Save").click();
  await expect(reader.getByRole("article", { name: /^Release bot/ })).toBeVisible();
  await inMenu(page, "Release bot", "Deactivate");
  await page.getByRole("alertdialog", { name: "Deactivate Release bot?" }).getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByRole("heading", { name: "No bots yet" })).toBeVisible();
});

test("E4-03 an incoming webhook posts until it is deleted", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/settings/webhooks"), reader = await mia.open("/c/general");
  await button(page, "New incoming webhook").click();
  await button(page, "Create webhook").click();
  await expect(field(page, "Name")).toHaveAccessibleDescription("Enter a name.");
  await expect(page.getByRole("combobox", { name: "Channel" })).toHaveAccessibleDescription("Pick a channel.");
  await field(page, "Name").fill("Builds");
  await page.getByRole("combobox", { name: "Channel" }).fill("gen");
  await page.getByRole("combobox", { name: "Channel" }).press("Enter");
  await button(page, "Create webhook").click();
  const dialog = page.getByRole("dialog"), address = (await dialog.getByRole("group", { name: "Address" }).locator("code").textContent())!;
  await expect(dialog.getByRole("group", { name: "Command" }).locator("code")).toContainText(address);
  await button(page, "Done").click();
  const post = () => fetch(address, { method: "POST", body: JSON.stringify({ text: "built" }) });
  expect((await post()).status).toBe(200);
  await expect(reader.getByRole("article", { name: /^Builds/ })).toContainText("built");

  const row = page.getByRole("list", { name: "Incoming" }).getByRole("listitem");
  await expect(row).toContainText("BuildsPosts in #general");
  await row.getByRole("button", { name: "Delete" }).click();
  const asks = page.getByRole("alertdialog", { name: "Delete “Builds”?" });
  await expect(asks).toHaveAccessibleDescription("Its address stops working at once.");
  await asks.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("heading", { name: "No webhooks yet" })).toBeVisible();
  expect((await post()).status).toBe(404);
});

test("E4-04 an outgoing webhook is told what happens in public", async ({ server }) => {
  const heard: { type: string; text: string | undefined }[] = [];
  const receiver = createServer((request, answer) => {
    let body = "";
    request.on("data", (part: Buffer) => { body += part.toString(); });
    request.on("end", () => {
      const { type, data } = JSON.parse(body) as { type: string; data: { message?: { text: string } } };
      heard.push({ type, text: data.message?.text });
      answer.writeHead(200).end();
    });
  });
  await new Promise<void>((ready) => { receiver.listen(0, "127.0.0.1", ready); });
  try {
    const mia = await server.setup(), page = await mia.open("/settings/webhooks"), url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/in`;
    await button(page, "New outgoing webhook").click();
    await expect(field(page, "Address")).toHaveAccessibleDescription("It gets everything that happens in public channels.");
    await field(page, "Address").fill(url);
    await button(page, "Create webhook").click();
    await expect(page.getByRole("dialog").getByRole("group", { name: "Signing secret" }).locator("code")).toHaveText(/^[\w-]{43}$/);
    await button(page, "Done").click();
    await expect(page.getByRole("list", { name: "Outgoing" }).getByRole("listitem")).toContainText(`${url}Made by you`);
    await mia.api("message.send", { channel: "general", text: "for everyone" });
    await expect.poll(() => heard).toContainEqual({ type: "message.created", text: "for everyone" });
  } finally {
    receiver.close();
  }
});

test.describe("with the demo team", () => {
  test.use({ serve: { kind: "team" } });

  test("an admin has no say over an owner, and a webhook stops with its maker", async ({ browser, server }) => {
    const mia = new Person(browser, server, MIA), tom = new Person(browser, server, TOM);
    const page = await tom.open("/settings/people");
    await expect(button(page, "More about Mia Larsen")).toHaveCount(0);
    await expect(button(page, "More about Tom Becker")).toHaveCount(0);
    await page.getByRole("textbox", { name: "Find someone" }).fill("priya");
    await expect(people(page)).toHaveText([/Priya Nair/]);
    await button(page, "More about Priya Nair").click();
    await expect(page.getByRole("menuitem")).toHaveText(["Make admin", "Password reset link", "Deactivate"]);
    await page.keyboard.press("Escape");
    await page.getByRole("textbox", { name: "Find someone" }).fill("zzz");
    await expect(page.getByRole("heading", { name: "Nobody matches “zzz”" })).toBeVisible();

    await tom.api("webhook.create", { kind: "outgoing", url: "http://127.0.0.1:9/tom" });
    await mia.api("user.set_role", { user: "tom", role: "member" });
    const hers = await mia.open("/settings/webhooks");
    await expect(hers.getByRole("listitem").filter({ hasText: "http://127.0.0.1:9/tom" })).toContainText("Stopped, because Tom Becker is no longer an admin. Make a new one.");
    for (const person of [mia, tom]) { expect(person.watch.take()).toEqual([]); await person.close(); }
  });
});
