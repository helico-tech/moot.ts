import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { MIA, Person } from "./person";

// Search (ui.md, 5.11).

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const field = (page: Page) => page.getByRole("textbox", { name: "Search messages" });
const results = (page: Page) => page.getByRole("list", { name: "Messages found" }).getByRole("listitem");
const heading = (page: Page, name: string) => page.getByRole("main").getByRole("heading", { name });

test("E3-06 a message is found by its words, and opens in its place @webkit", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), page = await mia.open("/c/general");
  const { id } = await mia.api("channel.create", { name: "plans" });
  await ben.api("channel.join", { channel: id });
  const root = await mia.api("message.send", { channel: id, text: "The **invoice** for March is in the folder" });
  const reply = await ben.api("message.send", { channel: id, text: "Which invoices?", thread: root.id });
  const { workspace: { general_id } } = await mia.api("client.boot", {});
  await ben.api("message.send", { channel: general_id, text: "An invoice came in" });

  await expect(page.getByRole("main", { name: "#general" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(field(page)).toBeFocused();
  await expect(heading(page, "Search messages")).toBeVisible();
  await page.keyboard.type("INVOICE");
  await expect(results(page)).toHaveCount(3);
  await expect(results(page).nth(0)).toContainText("An invoice came in");
  await expect(results(page).nth(1)).toContainText("in a thread");
  await expect(results(page).nth(2)).toContainText("The invoice for March is in the folder");
  await expect(results(page).locator("mark")).toHaveText(["invoice", "invoices", "invoice"]);
  await expect(page).toHaveURL("/search?q=INVOICE");

  await button(page, "In: any channel").click();
  await page.getByRole("combobox", { name: "Find a channel" }).fill("pla");
  await page.keyboard.press("Enter");
  await expect(results(page)).toHaveCount(2);
  await button(page, "From: anyone").click();
  await page.getByRole("option", { name: /Ben Okafor/ }).click();
  await expect(results(page)).toHaveCount(1);
  await button(page, "When: any time").click();
  await page.getByRole("menuitemradio", { name: "Last 7 days" }).click();
  await expect(results(page)).toHaveCount(1);

  // A reply opens in its thread, and Back leads to the same results.
  await field(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(results(page).getByRole("link")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`/c/${id}/t/${root.id}?m=${reply.id}`);
  await page.goBack();
  await expect(results(page)).toHaveCount(1);
  await expect(field(page)).toHaveValue("INVOICE");
  await field(page).fill("nothing like it");
  await expect(heading(page, "Nothing found for “nothing like it”")).toBeVisible();
  await button(page, "Search everywhere").click();
  await expect(button(page, "From: anyone")).toBeVisible();
  await field(page).fill("folder");
  await results(page).getByRole("link").click();
  await expect(page).toHaveURL(`/c/${id}?m=${root.id}`);
  await expect(page.getByRole("log").getByRole("article")).toContainText("The invoice for March");
});

test("E3-07 a search keeps what is private, and no text breaks it", async ({ server }) => {
  const mia = await server.setup(), cara = await server.join("cara", "Cara Lindt"), page = await cara.open("/search");
  const { id } = await mia.api("channel.create", { name: "money", kind: "private" });
  await mia.api("message.send", { channel: id, text: "The salaries, NEAR the end" });
  await expect(page.getByText("Words in any channel you can read. Results are newest first.")).toBeVisible();
  for (const text of ["salaries", 'NEAR("', "* *", '""', 'OR "', "' ; --"]) {
    await field(page).fill(text);
    await expect(heading(page, `Nothing found for “${text}”`), text).toBeVisible();
  }
  await button(page, "In: any channel").click();
  await expect(page.getByRole("option")).toHaveText(["Any channel", "general"]);
});

test.describe("with the demo team", () => {
  test.use({ serve: { kind: "team" } });
  let mia: Person;
  test.beforeEach(({ browser, server }) => { mia = new Person(browser, server, MIA); });
  test.afterEach(async () => {
    expect(mia.watch.take(), "what went wrong in her browser").toEqual([]);
    await mia.close();
  });

  test("E3-09 on a phone, and one that does not come", async () => {
    const page = await mia.open("/", { size: "phone" });
    await button(page, "Jump to or search").click();
    await page.getByRole("combobox").fill("frame");
    await page.getByRole("option", { name: "Search messages for “frame”" }).click();
    await expect(field(page)).toHaveValue("frame");
    await expect(results(page).first()).toBeVisible();
    await results(page).first().getByRole("link").click();
    await expect(page.getByRole("log")).toBeVisible();
    await page.goBack();
    await expect(results(page).first()).toBeVisible();

    mia.expectErrors(/500/);
    await page.route("**/api/v1/search.messages", (route) => route.fulfill({ status: 500 }));
    await field(page).fill("wheel");
    await expect(heading(page, "That didn’t work. Try again.")).toBeVisible();
    await page.unroute("**/api/v1/search.messages");
    await button(page, "Try again").click();
    await expect(heading(page, "That didn’t work. Try again.")).toHaveCount(0);
  });

  test("older results come when one scrolls, and are there on the way back", async () => {
    const page = await mia.open("/kit/lists"), { workspace: { general_id } } = await mia.api("client.boot", {});
    for (let i = 1; i <= 50; i++) await mia.api("message.send", { channel: general_id, text: `Number ${i} of the xylophones` });
    await page.goto("/search?q=xylophones");
    await expect(results(page).first()).toContainText("Number 50 of");
    await expect(async () => {
      await results(page).last().scrollIntoViewIfNeeded();
      await expect(results(page)).toHaveCount(50, { timeout: 500 });
    }).toPass();
    await results(page).filter({ hasText: "Number 3 of" }).getByRole("link").click();
    await expect(page.getByRole("log")).toBeVisible();
    await page.goBack();
    await expect(results(page).filter({ hasText: "Number 3 of" })).toBeInViewport();
  });
});
