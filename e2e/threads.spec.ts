import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import type { Person } from "./person";

// The pane of a thread: its replies, its own box, and what becomes of it (ui.md, 5.7 and "Threads" in section 6).

const pane = (page: Page) => page.getByRole("complementary", { name: "Thread in #general" });
const reply = (page: Page) => pane(page).getByRole("textbox", { name: "Reply in thread" });
const replies = (page: Page) => pane(page).getByRole("log", { name: "Replies" });
const texts = (page: Page) => replies(page).locator("[data-slot=message-text]");
const inChannel = (page: Page, text: string) => page.getByRole("log", { name: "Messages in #general" }).getByRole("article").filter({ hasText: text });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });

async function thread(root: Person, answers: Person[], n: number) {
  const { id } = await root.api("message.send", { channel: 1, text: "Who has the key?" }), ids: number[] = [];
  for (let i = 1; i <= n; i++) ids.push((await answers[i % answers.length]!.api("message.send", { channel: 1, thread: id, text: `reply ${i}` })).id);
  return { id, ids };
}

test("E2-01 a thread fills while one reads it, and its address opens it again", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  const { id } = await ben.api("message.send", { channel: 1, text: "Who has the key?" });
  const page = await mia.open("/c/1"), other = await ben.open("/c/1");
  await inChannel(page, "Who has the key?").hover();
  await button(page, "Reply to Ben Okafor’s message in thread").click();
  await expect(page).toHaveURL(`/c/1/t/${id}`);
  await expect(pane(page).getByRole("separator", { name: "No replies yet" })).toBeVisible();
  await expect(reply(page)).toBeFocused();
  await reply(page).fill("I have it.");
  await reply(page).press("Enter");
  await expect(texts(page)).toHaveText(["Who has the key?", "I have it."]);
  await expect(pane(page).getByRole("separator", { name: "1 reply" })).toBeVisible();

  const open = inChannel(other, "Who has the key?").getByRole("button", { name: /1 reply/ });
  await expect(open).toBeVisible();
  await expect(other.getByText("I have it.")).toHaveCount(0); // replies are not in the channel
  await open.click();
  await expect(texts(other)).toHaveText(["Who has the key?", "I have it."]);
  await reply(page).fill("In the drawer.");
  await reply(page).press("Enter");
  await expect(texts(other)).toHaveText(["Who has the key?", "I have it.", "In the drawer."]);
  await expect(inChannel(other, "Who has the key?").getByRole("button", { name: /2 replies/ })).toBeVisible();
  await other.reload();
  await expect(texts(other)).toHaveText(["Who has the key?", "I have it.", "In the drawer."]);
});

test("a long thread opens at its end, loads older replies, and a link leads to one of them", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), { id, ids } = await thread(mia, [mia, ben], 120);
  const page = await mia.open(`/c/1/t/${id}`);
  await expect(texts(page).last()).toHaveText("reply 120");
  await expect(texts(page).last()).toBeInViewport({ ratio: 1 });
  await expect(async () => {
    await replies(page).evaluate((el) => { el.scrollTop = 0; });
    await expect(texts(page).first()).toHaveText("Who has the key?", { timeout: 200 });
  }).toPass();
  await expect(pane(page).getByRole("separator", { name: "120 replies" })).toBeVisible();
  await button(page, "Jump to latest").click();
  await expect(texts(page).last()).toBeInViewport({ ratio: 1 });

  await page.goto(`/c/1/t/${id}?m=${ids[19]}`);
  await expect(replies(page).getByText("reply 20", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("That message is gone.")).toHaveCount(0);
  await ben.api("message.send", { channel: 1, thread: id, text: "news" });
  await button(page, "1 new message").click();
  await expect(texts(page).last()).toHaveText("news");
});

test("E2-08 a deleted root leaves its place, and the thread goes on", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), { id, ids } = await thread(mia, [ben], 1);
  const page = await ben.open(`/c/1/t/${id}`);
  await expect(texts(page)).toHaveText(["Who has the key?", "reply 1"]);
  await mia.api("message.delete", { message_id: id });
  await expect(replies(page).getByText("This message was deleted.")).toBeVisible();
  await reply(page).fill("Still here");
  await reply(page).press("Enter");
  await expect(replies(page).getByText("Still here")).toBeVisible();
  const { items } = await ben.api("message.list", { channel: 1, thread: id });
  for (const one of items) await ben.api("message.delete", { message_id: one.id });
  expect(items[0]!.id).toBe(ids[0]);
  await expect(pane(page)).toHaveCount(0); // with its last reply the root goes too
  await expect(page).toHaveURL("/c/1");
});

test("a thread that never was closes and says so", async ({ server }) => {
  const mia = await server.setup();
  mia.expectErrors(/404/);
  const page = await mia.open("/c/1/t/99999");
  await expect(page.getByText("That message is gone.")).toBeVisible();
  await expect(page).toHaveURL("/c/1");
  await expect(page.getByRole("textbox", { name: "Message #general" })).toBeFocused();
});

test("each thread has a draft of its own, and one that fails to go stays in it", async ({ server }) => {
  const mia = await server.setup(), one = await thread(mia, [mia], 1), two = await mia.api("message.send", { channel: 1, text: "Lunch?" });
  mia.expectErrors(/500/);
  const page = await mia.open(`/c/1/t/${one.id}`);
  await reply(page).fill("on its way");
  await page.waitForFunction((key) => localStorage.getItem(key) !== null, `moot.draft.1.${one.id}`);
  await page.goto(`/c/1/t/${two.id}`);
  await expect(reply(page)).toHaveValue("");
  await page.goto(`/c/1/t/${one.id}`);
  await expect(reply(page)).toHaveValue("on its way");
  await page.route("**/api/v1/message.send", (route) => route.fulfill({ status: 500 }));
  await reply(page).press("Enter");
  await expect(pane(page).getByText("Not sent.")).toBeVisible();
  await page.unroute("**/api/v1/message.send");
  await pane(page).getByRole("button", { name: "Try again" }).click();
  await expect(pane(page).getByText("Not sent.")).toHaveCount(0);
  await expect(texts(page)).toHaveText(["Who has the key?", "reply 1", "on its way"]);
});

test("E2-09 on a phone a thread is a page, and going back leads to the same place @webkit", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  await thread(ben, [mia], 1);
  for (let i = 1; i <= 40; i++) await ben.api("message.send", { channel: 1, text: `later ${i}` });
  await mia.api("channel.mark_read", { channel: 1 });
  const page = await mia.open("/c/1", { size: "phone" }), log = page.getByRole("log", { name: "Messages in #general" });
  await expect(inChannel(page, "later 40")).toBeInViewport();
  await expect(async () => {
    await log.evaluate((el) => { el.scrollTop = 0; });
    await expect(button(page, /1 reply/)).toBeInViewport({ timeout: 200 });
  }).toPass();
  const place = async () => (await inChannel(page, "Who has the key?").boundingBox())!.y, before = await place();
  await button(page, /1 reply/).tap();
  await expect(reply(page)).toBeInViewport({ ratio: 1 });
  await expect(log).toBeHidden();
  await reply(page).fill("Me");
  await button(page, "Send to thread").tap();
  await expect(replies(page).getByText("Me", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(button(page, /2 replies/)).toBeInViewport();
  expect(Math.abs((await place()) - before)).toBeLessThan(2);
});

test("E2-10 with the keys alone: react, open the thread, reply, and back to the message", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  await ben.api("message.send", { channel: 1, text: "Who has the key?" });
  const page = await mia.open("/c/1"), message = inChannel(page, "Who has the key?");
  await expect(page.getByRole("textbox", { name: "Message #general" })).toBeFocused();
  // Backwards one comes past what is in the message first.
  await expect(async () => {
    await page.keyboard.press("Shift+Tab");
    await expect(message).toBeFocused({ timeout: 100 });
  }).toPass();
  await page.keyboard.press("r");
  await expect(page.getByRole("combobox", { name: "Search emoji" })).toBeFocused();
  await page.keyboard.type("rocket");
  await page.keyboard.press("Enter");
  await expect(message.getByRole("button", { name: /🚀 1/ })).toBeVisible();
  await expect(message).toBeFocused();
  await page.keyboard.press("t");
  await expect(reply(page)).toBeFocused();
  await page.keyboard.type("I do");
  await page.keyboard.press("Enter");
  await expect(texts(page).last()).toHaveText("I do");
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await expect(message).toBeFocused();
});

test("in the thread of a channel one only looks at, the way in stands where the box would be", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  const { id } = await mia.api("channel.create", { name: "website" });
  const root = await mia.api("message.send", { channel: id, text: "The new page is up" });
  await mia.api("message.send", { channel: id, thread: root.id, text: "Have a look" });
  const page = await ben.open(`/c/${id}/t/${root.id}`), pane = page.getByRole("complementary", { name: "Thread" });
  await expect(pane.getByText("Have a look")).toBeVisible();
  await expect(pane.getByRole("textbox")).toHaveCount(0);
  await pane.getByRole("button", { name: "Join channel" }).click();
  await pane.getByRole("textbox", { name: "Reply in thread" }).fill("Nice");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await mia.api("message.list", { channel: id, thread: root.id })).items.map(({ text }) => text)).toContain("Nice");
});
