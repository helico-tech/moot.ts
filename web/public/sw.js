// Push only. No fetch handler and no cache: moot needs its server (docs/vision.md).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let told = {};
  try { told = event.data.json(); } catch { /* nothing in it that we can read */ }
  const { title = "moot", body = "", url = "/", tag = "moot" } = told;
  // Always show something: browsers drop a subscription whose pushes stay silent.
  event.waitUntil(self.registration.showNotification(title, { body, tag, icon: "/icon-192.png", badge: "/badge-96.png", data: { url } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openApp(event.notification.data.url));
});

async function openApp(url) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const app = windows.find((w) => w.visibilityState === "visible") ?? windows[0];
  if (!app) return self.clients.openWindow(url);
  await app.focus();
  app.postMessage({ type: "open", url }); // the page routes; no reload
}
