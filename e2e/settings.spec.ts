import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { OWNER, signIn } from "./person";

// Your account, and moot as an app (ui.md, 5.13; docs/design/testing.md, section 4.4, E5-01 and E5-05 to E5-09).

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const save = (page: Page) => button(page, "Save changes").click();
const saved = (page: Page) => expect(page.getByText("Saved.")).toBeVisible();
/** A picture of one colour, larger than moot keeps, and not square. */
const picture = async (page: Page) => Buffer.from(await page.evaluate(() => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 900, height: 600 }), context = canvas.getContext("2d")!;
  context.fillStyle = "#c04020";
  context.fillRect(0, 0, 900, 600);
  return canvas.toDataURL("image/png").split(",")[1]!;
}), "base64");

test("E5-01 a new name, picture and status are there for the others at once", async ({ server }) => {
  const mia = await server.setup(), ben = await server.join("ben", "Ben Okafor");
  await ben.api("message.send", { channel: "general", text: "Morning, all" });
  const hers = await mia.open("/c/general"), page = await ben.open("/settings/profile");
  await expect(hers.getByRole("article", { name: /^Ben Okafor/ })).toContainText("Morning, all");

  await field(page, "Name").fill("Ben O’Kafor");
  await field(page, "Status").fill("At the workshop");
  await page.locator("input[type=file]").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: await picture(page) });
  await expect(button(page, "Remove")).toBeVisible();
  const sent = page.waitForRequest(/\/api\/v1\/files\?/);
  await save(page);
  expect(new URL((await sent).url()).searchParams.get("width")).toBe("512");
  await saved(page);

  const article = hers.getByRole("article", { name: /^Ben O’Kafor/ });
  await expect(article).toContainText("Morning, all");
  await expect(article.locator("[data-slot=avatar] img")).toHaveJSProperty("naturalWidth", 512);
  const { me } = await ben.api("client.boot", {});
  expect([me.user.name, me.user.status]).toEqual(["Ben O’Kafor", "At the workshop"]);

  await button(page, "Remove").click();
  await save(page);
  await expect(article.locator("[data-slot=avatar] img")).toHaveCount(0);
});

test("the profile says what is wrong at its field, and is not left with changes on it", async ({ server }) => {
  const mia = await server.setup();
  await server.join("ben", "Ben Okafor");
  mia.expectErrors(/409/);
  const page = await mia.open("/c/general");
  await page.goto("/settings/people");
  await page.getByRole("link", { name: "Profile" }).click();
  const handle = field(page, "Handle"), asks = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await handle.fill("ben");
  await save(page);
  await expect(handle).toHaveAccessibleDescription("That handle is taken.");
  await expect(handle).toBeFocused();

  // By a link, and by the browser's Back.
  for (const leave of [() => page.getByRole("link", { name: "Invites" }).click(), () => page.goBack()]) {
    await leave();
    await expect(asks).toBeVisible();
    await expect(page).toHaveURL("/settings/profile");
    await asks.getByRole("button", { name: "Stay" }).click();
    await expect(asks).toHaveCount(0);
    await expect(handle).toHaveValue("ben");
  }
  await page.goBack();
  await asks.getByRole("button", { name: "Leave" }).click();
  await expect(page).toHaveURL("/settings/people");
  await page.goForward();
  await expect(handle).toHaveValue("mia");
  await field(page, "Name").fill("Mia L");
  await page.getByRole("link", { name: "Invites" }).click();
  await asks.getByRole("button", { name: "Leave" }).click();
  await expect(page).toHaveURL("/settings/invites");
  await page.getByRole("link", { name: "Profile" }).click();
  await field(page, "Name").fill("Mia L");
  await save(page);
  await saved(page);
  await page.getByRole("link", { name: "Invites" }).click(); // nothing is left to save
  await expect(page).toHaveURL("/settings/invites");
});

test("on a phone the settings are a list, and each page one step further @webkit", async ({ server }) => {
  const page = await (await server.setup()).open("/settings", { size: "phone" });
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  for (const name of ["Profile", "Notifications", "Password and sessions", "Access tokens", "People", "Invites", "Bots", "Webhooks", "Workspace"]) {
    await page.getByRole("link", { name: new RegExp(`^${name}`) }).tap();
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    await button(page, "Back to settings").tap();
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  }
});

test("E5-05 a session that is ended elsewhere goes to sign in", async ({ server, browser }) => {
  await server.setup();
  const ben = await server.join("ben", "Ben Okafor"), page = await ben.open("/settings/sessions");
  const other = await browser.newContext({ baseURL: server.url, userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0" });
  await signIn(other, server, { handle: "ben", password: OWNER.password });
  const there = await other.newPage();
  await there.goto("/c/general");
  await expect(there.getByRole("main", { name: "#general" })).toBeVisible();

  await page.reload();
  const rows = page.getByRole("list", { name: "Where you are signed in" }).getByRole("listitem"), firefox = rows.filter({ hasText: "Firefox on Linux" });
  await expect(rows.filter({ hasText: "This device" })).toContainText("Active now");
  await expect(rows.filter({ hasText: "This device" }).getByRole("button")).toHaveCount(0);
  await expect(firefox).toContainText("Last used today");
  await firefox.getByRole("button", { name: "Sign out" }).click();
  await expect(firefox).toHaveCount(0);
  await expect(there).toHaveURL("/login");
  await expect(there.getByText("You were signed out. Sign in to go on.")).toBeVisible();
  await other.close();
});

test("E5-06 another password: a wrong current one, and the right one", async ({ server }) => {
  await server.setup();
  const ben = await server.join("ben", "Ben Okafor"), page = await ben.open("/settings/sessions");
  ben.expectErrors(/400/);
  const current = field(page, "Current password"), next = field(page, "New password"), change = () => button(page, "Change password").click();
  await expect(current).toBeFocused();
  await current.fill("not the right one");
  await next.fill("short");
  await change();
  await expect(next).toHaveAccessibleDescription("Use at least 10 characters.");
  await next.fill("another password");
  await change();
  await expect(current).toHaveAccessibleDescription("That’s not your current password.");
  await expect(current).toBeFocused();
  await current.fill(OWNER.password);
  await change();
  await expect(page.getByText("Your password is changed.")).toBeVisible();
  await expect(current).toHaveValue("");
  await expect(page.getByRole("list", { name: "Where you are signed in" }).getByRole("listitem")).toHaveCount(1);
  await page.reload();
  await expect(current).toBeVisible(); // still signed in
});

test("an access token is shown once, and stops when it is revoked", async ({ server }) => {
  await server.setup();
  const ben = await server.join("ben", "Ben Okafor"), page = await ben.open("/settings/tokens");
  await expect(page.getByRole("heading", { name: "No tokens yet" })).toBeVisible();
  await button(page, "New token").click();
  const dialog = page.getByRole("dialog", { name: "New token" }), secret = dialog.getByRole("group", { name: "Access token" }).locator("code");
  await button(page, "Create token").click();
  await expect(field(page, "Name")).toHaveAccessibleDescription("Enter a name.");
  await field(page, "Name").fill("laptop");
  await page.keyboard.press("Enter");
  await expect(secret).toHaveText(/^moot_[\w-]{43}$/);
  await expect(dialog.getByRole("button", { name: "Copy" }).first()).toBeFocused();
  await expect(dialog.getByRole("group", { name: "Command" }).locator("code")).toHaveText(`moot login ${server.url} --token`);
  await expect(dialog.getByRole("group", { name: "MCP address" }).locator("code")).toHaveText(`${server.url}/mcp`);
  const token = (await secret.textContent())!;
  const ask = async () => (await fetch(`${server.url}/api/v1/client.boot`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: "{}" })).status;
  expect(await ask()).toBe(200);
  await button(page, "Done").click();
  await page.reload();
  const row = page.getByRole("list", { name: "Access tokens" }).getByRole("listitem");
  await expect(row).toContainText("laptop");
  await expect(page.getByText(token)).toHaveCount(0);

  await row.getByRole("button", { name: "Revoke" }).click();
  const asks = page.getByRole("alertdialog", { name: "Revoke “laptop”?" });
  await expect(asks).toHaveAccessibleDescription("Anything using it stops working at once.");
  await asks.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByRole("heading", { name: "No tokens yet" })).toBeVisible();
  expect(await ask()).toBe(401);
});

test.describe("notifications on this device", () => {
  test.use({ serviceWorkers: "allow" });

  test("E5-07 a push shows, and a press on it opens its message", async ({ server, context, page }) => {
    await server.setup();
    await server.join("ben", "Ben Okafor");
    await signIn(context, server, { handle: "ben", password: OWNER.password });
    await context.grantPermissions(["notifications"], { origin: server.url });
    // The real one needs the push service of the browser's maker.
    await page.addInitScript(() => {
      const endpoint = "https://fcm.googleapis.com/fcm/send/test";
      let sub: PushSubscription | null = null;
      PushManager.prototype.getSubscription = () => Promise.resolve(sub);
      PushManager.prototype.subscribe = async () => {
        const { publicKey } = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
        const text = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
        const keys = { p256dh: text(await crypto.subtle.exportKey("raw", publicKey)), auth: text(new ArrayBuffer(16)) };
        return (sub = { endpoint, toJSON: () => ({ endpoint, keys }), unsubscribe: () => { sub = null; return Promise.resolve(true); } } as unknown as PushSubscription);
      };
    });
    await page.goto("/settings/notifications");
    const on = page.getByRole("switch"), told = page.waitForResponse("**/api/v1/push.subscribe");
    await expect(on).not.toBeChecked();
    await on.click();
    expect((await told).status()).toBe(200);
    await expect(on).toBeChecked();

    // As the browser gets it from the push service.
    const devtools = await context.newCDPSession(page), registration = new Promise<string>((found) => {
      devtools.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => { if (registrations[0]) found(registrations[0].registrationId); });
    });
    await devtools.send("ServiceWorker.enable");
    await devtools.send("ServiceWorker.deliverPushMessage", {
      origin: server.url, registrationId: await registration,
      data: JSON.stringify({ title: "Mia Larsen in #general", body: "Can you look?", tag: "message-1", url: "/c/general?m=1" }),
    });
    const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(({ title, body, tag, data }) => ({ title, body, tag, data: data as unknown })));
    await expect.poll(shown).toEqual([{ title: "Mia Larsen in #general", body: "Can you look?", tag: "message-1", data: { url: "/c/general?m=1" } }]);

    const [worker] = context.serviceWorkers();
    await worker!.evaluate(async () => {
      const scope = self as unknown as { registration: ServiceWorkerRegistration; clients: { matchAll: (options: object) => Promise<{ postMessage: (data: object) => void }[]> } };
      const [one] = await scope.registration.getNotifications(), [app] = await scope.clients.matchAll({ type: "window", includeUncontrolled: true });
      app!.postMessage({ type: "open", url: (one!.data as { url: string }).url }); // a made-up press may not focus a window
    });
    await expect(page.getByRole("main", { name: "#general" })).toBeVisible();

    await page.goBack();
    await expect(on).toBeChecked();
    const ended = page.waitForResponse("**/api/v1/push.unsubscribe");
    await on.click();
    expect((await ended).status()).toBe(200);
    await expect(on).not.toBeChecked();
  });
});

test("E5-08 on plain HTTP it says what is missing", async ({ server, page, context }) => {
  await server.setup();
  const answer = await context.request.post(`${server.url}/api/v1/auth.login`, { data: OWNER, headers: { origin: server.url } });
  const [name, value] = answer.headers()["set-cookie"]!.split(";")[0]!.split("=");
  await context.addCookies([{ name: name!, value: value!, url: server.lanUrl }]);
  await page.goto(`${server.lanUrl}/settings/notifications`);
  await expect(page.getByText("Needs HTTPS. Until then you’ll see counts in the sidebar and the tab.")).toBeVisible();
  const on = page.getByRole("switch");
  await expect(on).not.toBeChecked();
  await expect(on).toBeDisabled();

  // Your own level needs no HTTPS.
  await page.getByRole("radio", { name: "Every message" }).click();
  await expect.poll(async () => (await context.request.post(`${server.url}/api/v1/client.boot`, { data: {}, headers: { origin: server.url } })).json()).toHaveProperty("me.notify", "all");
  await page.reload();
  await expect(page.getByRole("radio", { name: "Every message" })).toBeChecked();
});

test("E5-09 moot can be installed as an app", async ({ server, page }) => {
  await page.goto("/login");
  const href = await page.locator("link[rel=manifest]").getAttribute("href"), answer = await page.request.get(href!);
  expect(answer.headers()["content-type"]).toBe("application/manifest+json");
  const manifest = (await answer.json()) as { name: string; start_url: string; display: string; icons: { src: string; sizes: string; purpose?: string }[] };
  expect(manifest).toMatchObject({ name: "moot", start_url: "/", display: "standalone" });
  expect(manifest.icons.map(({ purpose }) => purpose ?? "any")).toEqual(["any", "any", "maskable"]);
  for (const { src, sizes } of [...manifest.icons, { src: "/badge-96.png", sizes: "96x96" }]) {
    const real = await page.evaluate(async (src) => { const image = new Image(); image.src = src; await image.decode(); return `${image.naturalWidth}x${image.naturalHeight}`; }, src);
    expect(real, src).toBe(sizes);
  }
  const worker = await page.request.get(`${server.url}/sw.js`);
  expect(worker.headers()["cache-control"]).toBe("no-cache");
  const errors = await (await page.context().newCDPSession(page)).send("Page.getAppManifest");
  expect(errors.errors).toEqual([]);
});
