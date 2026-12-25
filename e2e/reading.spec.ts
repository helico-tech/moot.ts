import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import type { Person } from "./person";

// How messages are kept and shown: unread, text, actions, reactions, files, direct messages and private channels (ui.md, 5.3, 5.5 and section 6).

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const log = (page: Page) => page.getByRole("log");
const said = (page: Page, text: string) => log(page).getByRole("article").filter({ has: page.locator("[data-slot=message-text]").getByText(text, { exact: true }) });
const texts = (page: Page) => log(page).locator("[data-slot=message-text]");
const row = (page: Page, name: string | RegExp) => page.getByRole("navigation").getByRole("link", { name });
const item = async (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true }).click();
const says = (who: Person, text: string, more: { channel?: number; thread?: number } = {}) => who.api("message.send", { channel: 1, text, ...more });

/** Presses a message on a phone for as long as it takes. */
async function hold(page: Page, text: string) {
  const words = page.locator("[data-slot=message-text]").getByText(text, { exact: true }), box = (await words.boundingBox())!;
  const at = { pointerType: "touch", isPrimary: true, clientX: box.x + 5, clientY: box.y + 5 };
  await words.dispatchEvent("pointerdown", at);
  await expect(page.locator("[data-slot=sheet]")).toBeVisible();
  await words.dispatchEvent("pointerup", at);
}

test("E1-05 what is new is marked, and the mark goes when it is read", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), { id } = await ben.api("channel.create", { name: "random" });
  await says(mia, "before");
  const page = await ben.open("/c/1");
  await expect(said(page, "before")).toBeVisible();
  await expect.poll(async () => (await ben.api("channel.show", { channel: 1 })).me!.unread_count).toBe(0);
  await page.goto(`/c/${id}`);
  await says(mia, "first new");
  await says(mia, "second new");
  await expect(row(page, "general, unread")).toBeVisible();
  await row(page, "general, unread").click();
  await expect(page.getByRole("separator")).toHaveText(["Today", "New"]);
  const [line, first, old] = await Promise.all([page.getByRole("separator", { name: "New" }).boundingBox(), said(page, "first new").boundingBox(), said(page, "before").boundingBox()]);
  expect(old!.y).toBeLessThan(line!.y);
  expect(line!.y).toBeLessThan(first!.y);
  await expect(row(page, "general")).toHaveAccessibleName("general"); // read by now
  await expect(page.getByRole("separator", { name: "New" })).toBeVisible(); // and the line stays

  await row(page, "random").click();
  await expect(page.getByRole("main", { name: "#random" })).toBeVisible();
  await row(page, "general").click();
  await expect(said(page, "second new")).toBeVisible();
  await expect(page.getByRole("separator")).toHaveText(["Today"]);
});

test("more than fits opens at the first new message, a quarter from the top", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  for (let n = 1; n <= 30; n++) await says(mia, `old ${n}`);
  await ben.api("channel.mark_read", { channel: 1 });
  for (let n = 1; n <= 70; n++) await says(mia, `new ${n}`);
  const page = await ben.open("/c/1"), line = page.getByRole("separator", { name: "New" });
  await expect(line).toBeInViewport();
  const place = async () => { const [at, box] = [(await line.boundingBox())!, (await log(page).boundingBox())!]; return (at.y - box.y) / box.height; };
  await expect.poll(place).toBeGreaterThan(0.2);
  expect(await place()).toBeLessThan(0.35);
  expect((await ben.api("channel.show", { channel: 1 })).me!.unread_count).toBe(70); // the newest is not on the screen
  await expect(button(page, "Jump to latest")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(said(page, "new 70")).toBeInViewport();
  await expect.poll(async () => (await ben.api("channel.show", { channel: 1 })).me!.unread_count).toBe(0);
});

test("E1-10 a message is edited and deleted, and the others see it at once", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  await says(ben, "from Ben");
  await says(mia, "to delete");
  await says(mia, "to edti");
  const page = await mia.open("/c/1"), other = await ben.open("/c/1");
  await page.getByRole("textbox", { name: "Message #general" }).press("ArrowUp");
  const box = page.getByRole("group", { name: "Edit message" }).getByRole("textbox");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("to edti");
  await box.fill("something else");
  await box.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message #general" })).toBeFocused();
  await expect(said(page, "to edti")).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await box.fill("to edit");
  await box.press("Enter");
  await expect(texts(other).last()).toHaveText("to edit (edited)");
  await expect(texts(page).last()).toHaveText("to edit (edited)");

  await said(page, "to delete").hover();
  await button(page, "More for Mia Larsen’s message").click();
  await item(page, "Delete");
  const dialog = page.getByRole("alertdialog", { name: "Delete this message?" });
  await expect(dialog).toContainText("It goes away for everyone.");
  await expect(dialog.getByRole("blockquote")).toHaveText("to delete");
  await button(page, "Delete").click();
  await expect(texts(other)).toHaveText(["from Ben", "to edit (edited)"]);
  await expect(texts(page)).toHaveText(["from Ben", "to edit (edited)"]);

  // Nobody changes what another person wrote. Mia runs the workspace, so she can take it away.
  await texts(other).last().hover();
  await button(other, "More for Mia Larsen’s message").click();
  await expect(other.getByRole("menuitem")).toHaveText(["Copy text", "Copy link"]);
  await said(page, "from Ben").hover();
  await button(page, "More for Ben Okafor’s message").click();
  await expect(page.getByRole("menuitem")).toHaveText(["Copy text", "Copy link", "Delete"]);
});

test("E1-11 marks read well, and nothing that somebody types runs", async ({ server }) => {
  const mia = await server.setup(), hostile = [
    "<script>window.pwned=1</script>", "<img src=x onerror=window.pwned=1>", "\"><svg onload=window.pwned=1>", "[x](javascript:window.pwned=1)", "![x](https://attacker.example/x.png)",
  ];
  for (const text of ["**bold** and _it_ and `code`", "```\nconst a = 1;\n```", "- one\n- two", ...hostile, "🎉🎉"]) await says(mia, text);
  const page = await mia.open("/c/1"), asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await expect(page.getByRole("log").getByRole("strong")).toHaveText("bold");
  await expect(page.getByRole("log").getByRole("listitem")).toHaveText(["one", "two"]);
  for (const text of hostile.slice(0, 3)) await expect(said(page, text)).toHaveCount(1);
  await expect(page.getByRole("log").getByRole("link", { name: "x" })).toHaveAttribute("href", "https://attacker.example/x.png");
  await expect(page.locator("[data-slot=message-emoji]")).toHaveCSS("font-size", "28px");
  expect(await page.evaluate(() => "pwned" in window)).toBe(false);
  expect(asked.filter((url) => url.includes("attacker"))).toEqual([]);
  await page.locator("pre").hover();
  await button(page, "Copy code").click();
  await expect(button(page, "Copied")).toBeVisible();
});

test("E2-02 reactions count on every page, and mine stand out", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), cara = await server.join("cara", "Cara Silva"), { id } = await says(mia, "lunch?");
  const page = await ben.open("/c/1"), other = await mia.open("/c/1");
  await mia.api("message.react", { message_id: id, emoji: "🎉" });
  await expect(button(page, "🎉 1")).toHaveAttribute("aria-pressed", "false");
  await button(page, "🎉 1").click();
  await expect(button(page, "🎉 2, you reacted")).toHaveAttribute("aria-pressed", "true");
  await cara.api("message.react", { message_id: id, emoji: "🎉" });
  await expect(button(other, "🎉 3, you reacted")).toBeVisible();
  await page.mouse.move(0, 0);
  await button(page, "🎉 3, you reacted").hover();
  await expect(page.locator("[data-slot=tooltip]")).toHaveText("Mia Larsen, Cara Silva and you reacted with 🎉");
  await button(page, "🎉 3, you reacted").click();
  await expect(button(page, "🎉 2")).toBeVisible();
  await expect(button(other, "🎉 2, you reacted")).toBeVisible();

  // One that the server does not take goes back.
  ben.expectErrors(/500/);
  await page.route("**/api/v1/message.react", (route) => route.fulfill({ status: 500 }));
  await button(page, "🎉 2").click();
  await expect(page.getByRole("alert")).toContainText("That didn’t work. Try again.");
  await expect(button(page, "🎉 2")).toBeVisible();
});

test("E2-10 a message with the keyboard alone: react, open its thread, and back to it", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  await says(ben, "one");
  await says(ben, "two");
  const page = await mia.open("/c/1"), message = said(page, "one");
  await expect(message).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message #general" })).toBeFocused();
  await said(page, "two").focus();
  await page.keyboard.press("ArrowUp");
  await expect(message).toBeFocused();
  await page.keyboard.press("r");
  await page.getByRole("combobox", { name: "Search emoji" }).fill("tada");
  await page.keyboard.press("Enter");
  await expect(button(page, "🎉 1, you reacted")).toBeVisible();
  await expect(message).toBeFocused();
  await page.keyboard.press("t");
  await expect(page.getByRole("complementary", { name: "Thread in #general" })).toBeVisible();
  await page.keyboard.type("an answer");
  await page.keyboard.press("Enter");
  await expect(button(page, /^1 reply/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary")).toHaveCount(0);
  await expect(message).toBeFocused();
});

test("Tab goes from a message through its toolbar to the box, and back to it @webkit", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  await says(ben, "one");
  const page = await mia.open("/c/1"), box = page.getByRole("textbox", { name: "Message #general" });
  await expect(said(page, "one")).toBeVisible();
  await expect(box).toBeFocused();
  await said(page, "one").focus();
  for (const name of ["Ben Okafor’s profile", "React to Ben Okafor’s message", "Reply to Ben Okafor’s message in thread", "More for Ben Okafor’s message"]) {
    await page.keyboard.press("Tab");
    await expect(button(page, name)).toBeFocused();
  }
  await page.keyboard.press("Tab");
  await expect(box).toBeFocused();
  await expect(page.getByRole("toolbar")).toHaveCount(0);
});

test("a profile leads back to the message it was opened from @webkit", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  await says(ben, "one");
  await says(ben, "ask @mia");
  await says(mia, "two");
  const page = await mia.open("/c/1"), profile = page.getByRole("complementary", { name: "Profile in #general" });
  for (const [text, opener] of [["one", said(page, "one").getByRole("button", { name: "Ben Okafor’s profile" })], ["ask", page.getByRole("link", { name: "@mia" })]] as const) {
    await opener.click();
    await expect(profile).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(profile).toHaveCount(0);
    await expect(log(page).getByRole("article").filter({ hasText: text })).toBeFocused();
  }
});

test("after a delete the focus is on the next message, or the one before, or in the box @webkit", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  for (const text of ["one", "two", "three"]) await says(mia, text);
  await says(ben, "an answer", { thread: (await says(mia, "root")).id });
  const page = await mia.open("/c/1"), box = page.getByRole("textbox", { name: "Message #general" }), deleted = page.getByRole("article", { name: /^Deleted message/ });
  const remove = async (text: string) => {
    await said(page, text).focus();
    await page.keyboard.press("Delete");
    await expect(button(page, "Cancel")).toBeFocused();
    await button(page, "Delete").press("Enter");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(said(page, text)).toHaveCount(0);
  };
  await expect(said(page, "root")).toBeVisible();
  await expect(box).toBeFocused();
  await remove("two");
  await expect(said(page, "three")).toBeFocused();
  await remove("root");
  await expect(deleted).toBeFocused(); // it leaves its place
  await says(mia, "last");
  await remove("last");
  await expect(deleted).toBeFocused();
  // The message of a thread without answers closes the pane with it.
  await said(page, "one").focus();
  await page.keyboard.press("t");
  const pane = page.getByRole("complementary", { name: "Thread in #general" });
  await expect(pane.getByRole("textbox")).toBeFocused();
  await pane.getByRole("article").focus();
  await page.keyboard.press("Delete");
  await button(page, "Delete").press("Enter");
  await expect(pane).toHaveCount(0);
  await expect(box).toBeFocused();
});

test("the toolbar goes with the mouse after an edit from its menu @webkit", async ({ server }) => {
  const mia = await server.setup();
  await says(mia, "fox");
  await says(mia, "hen");
  const page = await mia.open("/c/1"), edit = page.getByRole("group", { name: "Edit message" });
  for (const end of ["Escape", "Enter"]) {
    await said(page, "fox").hover();
    await button(page, "More for Mia Larsen’s message").click();
    await item(page, "Edit");
    await expect(edit.getByRole("textbox")).toBeFocused();
    await page.keyboard.press(end);
    await expect(edit).toHaveCount(0);
    await page.getByRole("textbox", { name: "Message #general" }).click();
    await said(page, "hen").hover();
    await expect(said(page, "hen").getByRole("toolbar")).toBeVisible();
    await expect(page.getByRole("toolbar")).toHaveCount(1);
  }
});

test("E2-03 a mention stands out for who is named, and is no more than new for the others", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), cara = await server.join("cara", "Cara Silva");
  const { id } = await ben.api("channel.create", { name: "random" });
  const page = await ben.open(`/c/${id}`);
  await cara.api("channel.join", { channel: id });
  const other = await cara.open(`/c/${id}`);
  await expect(row(page, "general")).toBeVisible();
  await expect(row(other, "general")).toBeVisible();
  await says(mia, "`@ben` in code");
  await expect(row(page, "general, unread")).toBeVisible();
  await says(mia, "@ben can you look?");
  await expect(row(page, "general, 1 new for you")).toBeVisible();
  await expect(row(other, "general, unread")).toBeVisible();
  await row(page, "general, 1 new for you").click();
  await expect(log(page).getByRole("link", { name: "@ben" })).toHaveCount(1);
  await expect(log(page).getByRole("article").last()).toHaveAttribute("data-for-me", "true");
  await log(page).getByRole("link", { name: "@ben" }).click();
  await expect(page.getByRole("complementary", { name: "Profile in #general" })).toContainText("Ben Okafor");
});

test("E2-08 a deleted message with answers leaves its place, and goes with the last of them", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), root = await says(mia, "the root"), reply = await says(ben, "the answer", { thread: root.id });
  const page = await ben.open(`/c/1/t/${root.id}`), pane = page.getByRole("complementary", { name: "Thread in #general" });
  await expect(pane).toContainText("the answer");
  await mia.api("message.delete", { message_id: root.id });
  await expect(log(page).first()).toContainText("This message was deleted.");
  await expect(pane).toContainText("This message was deleted.");
  await expect(pane).toContainText("the answer");
  await ben.api("message.delete", { message_id: reply.id });
  await expect(pane).toHaveCount(0);
  await expect(log(page).getByRole("article")).toHaveCount(0);
});

test("answers for me that I have not seen are led to, also when the channel is read", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), { id } = await mia.api("channel.create", { name: "random" });
  const root = await says(mia, "a question");
  const page = await mia.open(`/c/${id}`);
  await says(ben, "an answer", { thread: root.id });
  await row(page, "general, 1 new for you").click();
  await expect(button(page, "New replies in a thread")).toBeVisible();
  await expect(row(page, "general")).toHaveAccessibleName("general");
  await button(page, "New replies in a thread").click();
  await expect(page).toHaveURL(`/c/1/t/${root.id}`);
  await expect(page.getByRole("complementary")).toContainText("an answer");
  await expect(button(page, "New replies in a thread")).toHaveCount(0);
});

test("E1-08 a private channel closes for who is taken out of it", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), { id } = await mia.api("channel.create", { name: "money", kind: "private" });
  await says(mia, "a secret", { channel: id });
  const page = await ben.open(`/c/${id}`);
  await expect(page.getByRole("heading", { name: "There’s nothing here for you" })).toBeVisible();
  await mia.api("channel.add_member", { channel: id, user: "ben" });
  await row(page, "money").click();
  await expect(said(page, "a secret")).toBeVisible();
  await mia.api("channel.remove_member", { channel: id, user: "ben" });
  await expect(page.getByText("You’re no longer in #money.")).toBeVisible();
  await expect(page).toHaveURL("/c/1");
  await expect(row(page, "money")).toHaveCount(0);
  await page.goto(`/c/${id}`);
  await expect(page.getByRole("heading", { name: "There’s nothing here for you" })).toBeVisible();
});

test("a direct message says who it is with, and who can read it", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  await server.join("cara", "Cara Silva");
  const { id } = await mia.api("dm.open", { users: ["ben"] });
  await says(mia, "just us", { channel: id });
  const page = await ben.open(`/c/${id}`);
  await expect(page.getByRole("main", { name: "Mia Larsen" })).toContainText("This is the start of your messages with Mia Larsen. Only you two can read them.");
  await expect(said(page, "just us")).toBeVisible();
  await page.getByRole("heading", { level: 1 }).getByRole("button", { name: "Mia Larsen, open profile" }).click();
  await expect(page.getByRole("complementary", { name: "Profile in Mia Larsen" })).toBeVisible();
  const three = await mia.api("dm.open", { users: ["ben", "cara"] });
  await says(mia, "all of us", { channel: three.id });
  await page.goto(`/c/${three.id}`);
  await expect(page.getByRole("main")).toContainText("Only the people here can read them.");
  await expect(button(page, "3 people")).toBeVisible();
  const notes = await ben.api("dm.open", { users: ["ben"] });
  await page.goto(`/c/${notes.id}`);
  await expect(page.getByRole("main")).toContainText("This is the start of your notes to yourself.");
  await mia.api("user.deactivate", { user: "cara" });
  await page.goto(`/c/${(await mia.api("channel.show", { channel: id })).id}`);
  await expect(page.getByRole("textbox", { name: "Message Mia Larsen" })).toBeVisible();
});

test.describe("files", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/p2kQ3QAAAABJRU5ErkJggg==", "base64");
  /** Sends a message with these, over the page's own sign-in. */
  async function sends(page: Page, text: string, files: { name: string; type: string; body: Buffer; size?: string }[]) {
    const ids: number[] = [], origin = new URL(page.url()).origin;
    for (const { name, type, body, size = "" } of files) {
      const answer = await page.request.post(`/api/v1/files?name=${name}${size}`, { headers: { "content-type": type, origin }, data: body });
      expect(answer.ok(), await answer.text()).toBe(true);
      ids.push(((await answer.json()) as { id: number }).id);
    }
    const answer = await page.request.post("/api/v1/message.send", { headers: { origin }, data: { channel: 1, text, files: ids } });
    expect(answer.ok(), await answer.text()).toBe(true);
  }

  test("pictures keep their room, open in the viewer, and what cannot be shown says so", async ({ server }) => {
    const mia = await server.setup(), page = await mia.open("/c/1");
    await expect(log(page)).toBeVisible();
    await page.route("**/late.png", async (route) => { await new Promise((go) => setTimeout(go, 500)); await route.continue(); });
    await sends(page, "one", [{ name: "late.png", type: "image/png", body: PNG, size: "&width=800&height=400" }]);
    const box = (await button(page, "Open late.png").boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([400, 200]);
    await sends(page, "", [{ name: "a.png", type: "image/png", body: PNG }, { name: "b.png", type: "image/png", body: PNG }]);
    await button(page, "Open a.png").click();
    const viewer = page.getByRole("dialog", { name: "a.png" });
    await expect(viewer).toContainText("Mia Larsen, ");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("dialog", { name: "b.png" }).getByRole("img", { name: "b.png" })).toBeVisible();
    await button(page, "Next picture").click();
    await expect(viewer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button(page, "Open a.png")).toBeFocused();

    mia.expectErrors(/404/);
    await page.route("**/gone.png", (route) => route.fulfill({ status: 404 }));
    await sends(page, "", [{ name: "gone.png", type: "image/png", body: PNG }]);
    await expect(page.locator("[data-slot=file-card]")).toContainText("Can’t show this file");
  });

  test("E3-08 a file that is deleted goes for everyone", async ({ server }) => {
    const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), page = await mia.open("/c/1"), other = await ben.open("/c/1");
    await expect(log(page)).toBeVisible();
    await sends(page, "the plan", [{ name: "plan.pdf", type: "application/pdf", body: Buffer.from("%PDF-1.4 made up") }]);
    const card = other.locator("[data-slot=file-card]");
    await expect(card.getByRole("link").first()).toHaveAttribute("target", "_blank");
    await expect(card).toContainText("16 bytes");
    await card.hover();
    await button(other, "More for plan.pdf").click();
    await expect(other.getByRole("menuitem")).toHaveText(["Download"]);
    await page.locator("[data-slot=file-card]").hover();
    await button(page, "More for plan.pdf").click();
    await item(page, "Delete file");
    await expect(page.getByRole("alertdialog", { name: "Delete plan.pdf?" })).toBeVisible();
    await button(page, "Delete").click();
    await expect(card).toHaveCount(0);
    await expect(said(other, "the plan")).toBeVisible();
    await expect(said(page, "the plan")).toBeFocused();

    // Without a text the message goes with its last file. Until then its picture stands apart from the name.
    await says(ben, "from Ben");
    await sends(page, "", [{ name: "a.png", type: "image/png", body: PNG }]);
    const [message, picture] = [(await log(page).getByRole("article").last().boundingBox())!, (await button(page, "Open a.png").boundingBox())!];
    expect(Math.round(picture.y - message.y)).toBe(36); // 8, the name in 20, and 8
    await button(page, "Open a.png").hover();
    await button(page, "More for a.png").click();
    await item(page, "Delete file");
    await button(page, "Delete").click();
    await expect(button(page, "Open a.png")).toHaveCount(0);
    await expect(said(page, "from Ben")).toBeFocused();
  });
});

test("on a phone a pressed message has its sheet", async ({ server }) => {
  const mia = await server.setup(), { id } = await says(mia, "press me"), page = await mia.open("/c/1", { size: "phone" });
  await expect(said(page, "press me")).toBeVisible();
  await hold(page, "press me");
  const sheet = page.getByRole("dialog", { name: "Mia Larsen’s message" });
  await expect(sheet.getByRole("button")).toHaveText(["👍", "❤️", "😂", "🎉", "👀", "✅", "", "Reply in thread", "Copy text", "Copy link", "Edit", "Delete"]);
  await sheet.getByRole("button", { name: "React with 👀" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(button(page, "👀 1, you reacted")).toBeVisible();
  expect((await button(page, "👀 1, you reacted").boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await hold(page, "press me");
  await button(page, "Reply in thread").click();
  await expect(page).toHaveURL(`/c/1/t/${id}`);
  await page.goBack();
  await expect(said(page, "press me")).toBeInViewport();
});

test("on a phone one writes in the message that one edits, after its text @webkit", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1", { size: "phone" }), box = page.getByRole("textbox", { name: "Message #general" });
  await box.fill("tom says");
  await button(page, "Send").tap();
  await expect(log(page).locator('[data-message]:not([data-message^="-"])')).toHaveCount(1); // the server has it
  await hold(page, "tom says");
  await button(page, "Edit").tap();
  await expect(page.locator("[data-slot=sheet]")).toHaveCount(0);
  const edit = page.getByRole("group", { name: "Edit message" }).getByRole("textbox");
  await expect(edit).toBeFocused();
  await page.keyboard.type("ZZ");
  await expect(edit).toHaveValue("tom saysZZ");
  await expect(box).toHaveValue("");
  await button(page, "Cancel").tap();
  await hold(page, "tom says");
  await button(page, "Delete").tap();
  await expect(page.locator("[data-slot=sheet]")).toHaveCount(0);
  await expect(page.getByRole("alertdialog").getByRole("button", { name: "Cancel" })).toBeFocused();
});

test("on a phone every kind of message stays inside the screen", async ({ server, page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`${server.url}/kit/messages`);
  await expect(page.locator("[data-slot=file-card]")).toHaveCount(2);
  const wide = await page.locator("[data-slot=message]").evaluateAll((all) => all.filter((el) => [...el.querySelectorAll("*")].some((part) => part.getBoundingClientRect().right > innerWidth)).length);
  expect(wide).toBe(0);
  for (const line of await page.getByRole("button", { name: /repl(y|ies)/ }).all()) expect((await line.locator(".text-link").boundingBox())!.height).toBeLessThan(30);
});
