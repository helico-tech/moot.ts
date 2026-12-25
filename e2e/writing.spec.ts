import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { OWNER, signIn } from "./person";

// The box where a message is written: sending, what is kept, completions, emoji and files (ui.md, 5.4, 5.6 and "Sending" in section 6).

const SEND = "**/api/v1/message.send", UPLOAD = "**/api/v1/files?*";
const box = (page: Page, name = "Message #general") => page.getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const list = (page: Page) => page.getByRole("log", { name: "Messages in #general" });
const said = (page: Page, text: string | RegExp) => list(page).getByRole("article").filter({ hasText: text });
const texts = (page: Page) => list(page).locator("[data-slot=message-text]");
const files = (page: Page) => page.getByRole("list", { name: "Files" }).getByRole("listitem");
const typingLine = (page: Page) => page.locator("[data-slot=typing]").first();
const textFile = (name: string, size = 2000) => ({ name, mimeType: "text/plain", buffer: Buffer.alloc(size, "a") });
/** Gives the page a file as the system does it: with a paste into the box, or dropped on the list. */
const give = (page: Page, how: "paste" | "drop", name: string) => (how === "paste" ? box(page) : list(page)).evaluate((el, { how, name }) => {
  const data = new DataTransfer();
  data.items.add(new File(["dropped or pasted"], name, { type: "text/plain" }));
  if (how === "paste") return void el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  for (const type of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
}, { how, name });

test("E1-04 a message arrives without reloading @webkit", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  const pages = [await mia.open("/c/1"), await ben.open("/c/1")] as const;
  for (const page of pages) await expect(box(page)).toBeFocused();
  for (const n of [1, 2, 3]) {
    for (const [i, page] of pages.entries()) {
      await box(page).fill(`${n} from ${i === 0 ? "Mia" : "Ben"}`);
      await box(page).press("Enter");
      await expect(box(page)).toHaveValue("");
      for (const other of pages) await expect(texts(other).last()).toHaveText(`${n} from ${i === 0 ? "Mia" : "Ben"}`);
    }
  }
  for (const page of pages) await expect(texts(page)).toHaveText(["1 from Mia", "1 from Ben", "2 from Mia", "2 from Ben", "3 from Mia", "3 from Ben"]);
});

test("E1-19 fast typing: twenty messages arrive in order, once each", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  const page = await mia.open("/c/1"), other = await ben.open("/c/1"), all = Array.from({ length: 20 }, (_, i) => `number ${i + 1}`);
  await expect(box(page)).toBeFocused();
  for (const text of all) {
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
  await expect(texts(page)).toHaveText(all);
  await expect(texts(other)).toHaveText(all);
  expect((await mia.api("message.list", { channel: 1 })).items.map(({ text }) => text)).toEqual(all);
});

test("E1-18 a text that is too long stays, and spaces are not sent", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1");
  await box(page).fill("   ");
  await box(page).press("Enter");
  await expect(button(page, "Send")).toBeDisabled();
  await box(page).fill("a".repeat(7499));
  await expect(page.getByText(/characters? left/)).toHaveCount(0);
  await box(page).fill("a".repeat(7999));
  await expect(page.getByText("1 character left")).toBeVisible();
  await box(page).fill("a".repeat(8001));
  await expect(page.getByText("1 character too long")).toBeVisible();
  await box(page).press("Enter");
  await expect(button(page, "Send")).toBeDisabled();
  await expect(box(page)).toHaveValue("a".repeat(8001));
  expect((await mia.api("message.list", { channel: 1 })).items).toEqual([]);
});

test("E1-13 what was written while the server was away is still there, and goes once @webkit", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  ben.expectErrors(/ERR_CONNECTION_REFUSED|Could not connect|WebSocket|Failed to load resource/);
  const page = await ben.open("/c/1");
  await expect(box(page)).toBeFocused();
  await server.stop();
  await box(page).fill("wait for me");
  await box(page).press("Enter");
  await expect(page.getByText("Not sent.")).toBeVisible();
  await expect(said(page, "wait for me")).toHaveCount(1);
  await server.start();
  for (const n of [1, 2, 3]) await mia.api("message.send", { channel: 1, text: `meanwhile ${n}` });
  await expect(said(page, "meanwhile 3")).toBeVisible({ timeout: 20_000 });
  await button(page, "Try again").last().click();
  await expect(page.getByText("Not sent.")).toHaveCount(0);
  await expect(texts(page)).toHaveText(["meanwhile 1", "meanwhile 2", "meanwhile 3", "wait for me"]);
  expect((await mia.api("message.list", { channel: 1 })).items.filter(({ text }) => text === "wait for me")).toHaveLength(1);
});

test("a message that was not sent is back after a reload, and goes or is thrown away", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1");
  mia.expectErrors(/500/);
  await page.route(SEND, (route) => route.fulfill({ status: 500 }));
  for (const text of ["first", "second"]) {
    await box(page).fill(text);
    await box(page).press("Enter");
  }
  await expect(page.getByText("Not sent.")).toHaveCount(2);
  await page.unroute(SEND);
  await page.reload();
  await expect(page.getByText("Not sent.")).toHaveCount(2);
  for (const [text, name] of [["first", "Delete"], ["second", "Try again"]] as const) {
    await said(page, text).getByRole("button", { name }).focus();
    await page.keyboard.press("Enter");
    await expect(said(page, text).getByText("Not sent.")).toHaveCount(0);
    await expect(box(page)).toBeFocused();
  }
  await expect(said(page, "first")).toHaveCount(0);
  await page.reload();
  await expect(texts(page)).toHaveText(["second"]);
});

test("a draft stays with its conversation, and with the person who wrote it", async ({ server, page, context, expectErrors }) => {
  expectErrors(/401/); // what the open page still says after its session has ended
  const mia = await server.setup();
  await server.join("ben", "Ben Okafor");
  const plans = await mia.api("channel.create", { name: "plans" });
  await signIn(context, server, OWNER);
  await page.goto("/c/1");
  await box(page).fill("not ready yet");
  await page.getByRole("link", { name: "plans" }).click();
  await expect(box(page, "Message #plans")).toHaveValue("");
  await box(page, "Message #plans").fill("a plan");
  await page.getByRole("link", { name: "general" }).click();
  await expect(box(page)).toHaveValue("not ready yet");
  await page.reload();
  await expect(box(page)).toHaveValue("not ready yet");

  // Her session ends, and Ben signs in in the same browser.
  await context.clearCookies();
  await signIn(context, server, { handle: "ben", password: OWNER.password });
  await page.goto("/c/1");
  await expect(box(page)).toHaveValue("");
  await context.clearCookies();
  await signIn(context, server, OWNER);
  await page.goto(`/c/${plans.id}`);
  await expect(box(page, "Message #plans")).toHaveValue("");
});

test("the same person finds the draft again after signing in", async ({ server, page, context, expectErrors }) => {
  expectErrors(/401/);
  await server.setup();
  await signIn(context, server, OWNER);
  await page.goto("/c/1");
  await box(page).fill("I will be back");
  await page.waitForFunction(() => localStorage.getItem("moot.draft.1") !== null);
  await context.clearCookies();
  await signIn(context, server, OWNER);
  await page.goto("/c/1");
  await expect(box(page)).toHaveValue("I will be back");
  await expect(box(page)).toBeFocused();
  await page.keyboard.type("!");
  await expect(box(page)).toHaveValue("I will be back!"); // one writes on
});

test("E2-03 @be, Enter: Ben is in the text, and hears of it", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor"), cara = await server.join("cara", "Cara Bell");
  for (const person of [ben, cara]) await person.api("channel.create", { name: `of-${person.handle}` });
  const [forBen, forCara] = [await ben.open("/c/of-ben"), await cara.open("/c/of-cara")], page = await mia.open("/c/1");
  await box(page).pressSequentially("hi @be");
  await expect(page.getByRole("option", { name: "Ben Okafor" })).toHaveAttribute("aria-selected", "true");
  await box(page).press("Enter");
  await expect(box(page)).toHaveValue("hi @ben ");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await box(page).press("Enter");
  await expect(forBen.getByRole("link", { name: "general, 1 new for you" })).toBeVisible();
  await expect(forCara.getByRole("link", { name: "general, unread" })).toBeVisible();
  await mia.api("message.send", { channel: 1, text: "`@ben`" });
  await expect(said(page, "@ben")).toHaveCount(2);
  await expect(forBen.getByRole("link", { name: "general, 1 new for you" })).toBeVisible();
});

test("the lists of @, # and : open, move and close with the keys", async ({ server }) => {
  const mia = await server.setup();
  await server.join("ben", "Ben Okafor");
  await mia.api("channel.create", { name: "website" });
  const lee = await server.join("lee", "Lee");
  await lee.api("channel.create", { name: "week-plan" });
  const page = await mia.open("/c/website"), at = box(page, "Message #website"), options = page.getByRole("option");
  await at.pressSequentially("@");
  await expect(options).toHaveText([/Ben Okafor.*not in this channel/, /Lee.*not in this channel/, /@channel.*Everyone in #website/]);
  await at.press("ArrowUp");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await at.press("Tab");
  await expect(at).toHaveValue("@channel ");
  await at.pressSequentially("in #we");
  await expect(options).toHaveText(["website", "week-plan"]);
  await at.press("ArrowDown");
  await at.press("Enter");
  await expect(at).toHaveValue("@channel in #week-plan ");
  await at.pressSequentially(":tad");
  await expect(options.first()).toContainText("tada");
  await at.press("Escape");
  await expect(options).toHaveCount(0);
  await at.pressSequentially("a:");
  await expect(at).toHaveValue("@channel in #week-plan 🎉");
  await at.pressSequentially(" `@b");
  await expect(options).toHaveCount(0);
});

test("the keys for bold and italic, undo, and a new line", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1");
  await box(page).fill("a big day");
  await box(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));
  await box(page).press("ControlOrMeta+b");
  await expect(box(page)).toHaveValue("a **big** day");
  await box(page).press("ControlOrMeta+b");
  await expect(box(page)).toHaveValue("a big day");
  await box(page).press("ControlOrMeta+i");
  await expect(box(page)).toHaveValue("a _big_ day");
  await box(page).press("ControlOrMeta+z");
  await expect(box(page)).toHaveValue("a big day");
  await box(page).press("ArrowRight");
  for (const _ of " day") await box(page).press("ArrowRight");
  await box(page).press("Shift+Enter");
  await box(page).pressSequentially("- one");
  await expect(box(page)).toHaveValue("a big day\n- one");
  await expect(page.getByText("Shift+Enter for a new line")).toBeVisible();
  expect((await mia.api("message.list", { channel: 1 })).items).toEqual([]);
});

test("Up in an empty box edits what one wrote last", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1");
  await box(page).fill("teh wheel");
  await box(page).press("Enter");
  await expect(list(page).locator('[data-message]:not([data-message^="-"])', { hasText: "teh wheel" })).toBeVisible(); // the server has it: on its way it has no id yet
  await box(page).press("ArrowUp");
  const edit = page.getByRole("group", { name: "Edit message" }).getByRole("textbox");
  await expect(edit).toBeFocused();
  await page.keyboard.type(" and more");
  await expect(edit).toHaveValue("teh wheel and more"); // one writes on
  await edit.fill("the wheel");
  await edit.press("Enter");
  await expect(said(page, "the wheel (edited)")).toBeVisible();
  await expect(box(page)).toBeFocused();
});

test("a message that ends with a name can be edited at once: no list opens over it", async ({ server }) => {
  const mia = await server.setup();
  await server.join("ben", "Ben Okafor");
  await mia.api("message.send", { channel: 1, text: "thanks @ben" });
  const page = await mia.open("/c/1"), edit = page.getByRole("group", { name: "Edit message" });
  await expect(said(page, "thanks @ben")).toBeVisible();
  await box(page).press("ArrowUp");
  await expect(edit.getByRole("textbox")).toBeFocused();
  await page.waitForTimeout(100); // the caret is told of a moment later
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(edit).toHaveCount(0);
});

test("a long name of a channel leaves the empty box one line high @webkit", async ({ server }) => {
  const mia = await server.setup(), name = "customer-support-and-warranty-claims-europe-2026", { id } = await mia.api("channel.create", { name });
  for (const [size, height] of [["desktop", 24], ["phone", 44]] as const) {
    const page = await mia.open(`/c/${id}`, { size });
    if (size === "desktop") await page.setViewportSize({ width: 1100, height: 800 });
    if (size === "desktop") await page.getByRole("button", { name: "1 person" }).click();
    expect((await box(page, `Message #${name}`).boundingBox())!.height, size).toBe(height);
    await box(page, `Message #${name}`).fill("a\nb");
    expect((await box(page, `Message #${name}`).boundingBox())!.height, size).toBeGreaterThan(height + 15);
  }
});

test("E2-05 who is typing shows, goes away by itself, and at once with the message", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  const page = await mia.open("/c/1"), other = await ben.open("/c/1");
  await expect(box(other)).toBeFocused();
  await box(page).pressSequentially("hel");
  await expect(typingLine(other)).toHaveText("Mia is typing…");
  await expect(typingLine(page)).toHaveText("");
  await expect(typingLine(other)).toHaveText("", { timeout: 7000 });
  await box(page).pressSequentially("lo");
  await expect(typingLine(other)).toHaveText("Mia is typing…");
  await box(page).press("Enter");
  await expect(said(other, "hello")).toBeVisible();
  await expect(typingLine(other)).toHaveText("");
});

test("an emoji from the picker goes where the caret is", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1"), search = page.getByRole("combobox", { name: "Search emoji" });
  await box(page).fill("well done");
  await box(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 4));
  await button(page, "Add an emoji").click();
  await expect(search).toBeFocused();
  await expect(page.getByRole("group", { name: "Recent" }).getByRole("option")).toHaveCount(6);
  await search.fill("zzzz");
  await expect(page.getByText("No emoji for “zzzz”")).toBeVisible();
  await search.fill("rocket");
  await search.press("Enter");
  await expect(box(page)).toHaveValue("well🚀 done");
  await expect(box(page)).toBeFocused();
  await button(page, "Add an emoji").click();
  await expect(page.getByRole("group", { name: "Recent" }).getByRole("option").first()).toHaveAccessibleName("rocket");
  for (const key of ["ArrowRight", "ArrowDown"]) await search.press(key);
  await expect(page.getByRole("group", { name: "Smileys and people" }).getByRole("option", { selected: true })).toHaveCount(1);
  await search.press("Escape");
  await expect(search).toHaveCount(0);
});

test("E3-01 files come in by the button, a paste and a drop, and go with the text @webkit", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  const page = await mia.open("/c/1"), other = await ben.open("/c/1");
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Add files").click();
  await (await chooser).setFiles(textFile("picked.txt"));
  await give(page, "paste", "pasted.txt");
  await give(page, "drop", "dropped.txt");
  await expect(files(page)).toHaveCount(3);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await button(page, "Remove pasted.txt").click();
  await expect(files(page)).toHaveCount(2);
  await box(page).fill("two files");
  await box(page).press("Enter");
  await expect(files(page)).toHaveCount(0);
  await expect(said(other, "two files")).toBeVisible();
  const [message] = (await ben.api("message.list", { channel: 1 })).items;
  expect(message!.files.map(({ name, size }) => [name, size])).toEqual([["picked.txt", 2000], ["dropped.txt", 17]]);
});

test("files stay in the order in which they were added, also when the first one takes long", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1");
  await page.route("**/api/v1/files?name=one.txt", async (route) => { await new Promise((go) => setTimeout(go, 400)); await route.continue(); });
  await page.locator("input[type=file]").setInputFiles([textFile("one.txt"), textFile("two.txt"), textFile("three.txt")]);
  await box(page).fill("three files");
  await box(page).press("Enter");
  await expect(files(page)).toHaveCount(0);
  await expect(said(page, "three files")).toBeVisible();
  const [message] = (await mia.api("message.list", { channel: 1 })).items;
  expect(message!.files.map(({ name }) => name)).toEqual(["one.txt", "two.txt", "three.txt"]);
});

test("a picture is measured, and goes without a text", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1");
  const png = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(60, 40);
    canvas.getContext("2d")!.fillRect(0, 0, 60, 40);
    return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
  });
  await page.locator("input[type=file]").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(png) });
  await expect(button(page, "Send")).toBeEnabled();
  await button(page, "Send").click();
  await expect.poll(async () => (await mia.api("message.list", { channel: 1 })).items[0]?.files.map(({ type, width, height }) => [type, width, height])).toEqual([["image/png", 60, 40]]);
});

test.describe("with a small limit", () => {
  test.use({ serve: { env: { MOOT_MAX_UPLOAD: "1000000" } } });

  test("E3-02 a file that is too big stays out, and the rest can go", async ({ server }) => {
    const mia = await server.setup(), page = await mia.open("/c/1");
    await box(page).fill("the small one");
    await page.locator("input[type=file]").setInputFiles([textFile("big.txt", 2_000_000), textFile("small.txt")]);
    await expect(page.getByRole("alert")).toContainText("big.txt is too big. The limit is 1 MB.");
    await expect(files(page)).toHaveCount(1);
    await expect(box(page)).toHaveValue("the small one");
    await box(page).press("Enter");
    await expect(said(page, "small.txt")).toBeVisible();
  });
});

test("E3-03 an upload that breaks says so, and works the second time", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1");
  mia.expectErrors(/ERR_CONNECTION_RESET|Failed to load resource|files\?/);
  await page.route(UPLOAD, (route) => route.abort("connectionreset"));
  await page.locator("input[type=file]").setInputFiles(textFile("plan.txt"));
  await expect(files(page).getByText("Upload failed.")).toBeVisible();
  await page.unroute(UPLOAD);
  await files(page).getByRole("button", { name: "Try again" }).click();
  await expect(files(page).getByText("Upload failed.")).toHaveCount(0);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await button(page, "Send").click();
  await expect(files(page)).toHaveCount(0);
  await expect.poll(async () => (await mia.api("message.list", { channel: 1 })).items.map((message) => message.files.length)).toEqual([1]);
});

test("a message that is sent during an upload goes when the file is in, and Esc takes it back", async ({ server }) => {
  const mia = await server.setup(), page = await mia.open("/c/1");
  const held = Promise.withResolvers<void>();
  await page.route(UPLOAD, async (route) => { await held.promise; await route.continue(); });
  await page.locator("input[type=file]").setInputFiles(textFile("plan.txt"));
  await box(page).fill("here it is");
  await box(page).press("Enter");
  await expect(button(page, "Send")).toHaveAttribute("aria-busy", "true");
  await expect(box(page)).not.toBeEditable();
  await box(page).press("Escape");
  await expect(box(page)).toBeEditable();
  await expect(box(page)).toHaveValue("here it is");
  await box(page).press("Enter");
  held.resolve();
  await expect(box(page)).toHaveValue("");
  await expect(said(page, "here it is")).toContainText("plan.txt");
});

test("E1-16 on a phone Enter makes a line, the button sends, and the box stays in view @webkit", async ({ server, browserName }) => {
  const mia = await server.setup(), page = await mia.open("/", { size: "phone" });
  await page.getByRole("link", { name: "general" }).click();
  await expect(box(page)).toBeInViewport({ ratio: 1 });
  await expect(button(page, "Mention someone")).toBeHidden();
  await box(page).fill("one");
  if (browserName === "chromium") { // WebKit's phone here has a mouse
    await expect(box(page)).toHaveValue("one");
    await box(page).press("Enter");
    await box(page).pressSequentially("two");
    await expect(box(page)).toHaveValue("one\ntwo");
  }
  await button(page, "Send").tap();
  await expect(said(page, "one")).toBeVisible();
  await expect(box(page)).toHaveValue("");
  await page.goBack();
  await expect(page.getByRole("link", { name: "general" })).toBeVisible();
  await expect(box(page)).toHaveCount(0);
});
