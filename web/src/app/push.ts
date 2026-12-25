import { useEffect, useEffectEvent } from "react";
import { useNavigate } from "react-router";
import { call } from "@/api/client";
import { keep, kept } from "@/lib/kept";

/** Notifications in this browser. Three of these are why they cannot be: plain HTTP, an iPhone where moot is a page in Safari, and a browser that has none. */
export type Push = "off" | "on" | "blocked" | "http" | "iphone" | "unknown";

/** Whose they are. The browser's own subscription outlives a sign-in, and the server's does not. */
const WHOSE = "push";

/** An iPad says that it is a Mac, but no Mac has a screen that one touches. */
const onApplePhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
const installed = () => matchMedia("(display-mode: standalone)").matches;

const subscription = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();

async function tell(sub: PushSubscription) {
  const { endpoint = "", keys = {} } = sub.toJSON();
  await call("push.subscribe", { endpoint, p256dh: keys.p256dh ?? "", auth: keys.auth ?? "" });
}

/** How it is now, for this person. */
export async function pushState(me: number): Promise<Push> {
  if (!window.isSecureContext) return "http";
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return onApplePhone() && !installed() ? "iphone" : "unknown";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && kept(WHOSE) === String(me) && (await subscription()) ? "on" : "off";
}

/** From a click: browsers refuse to ask for permission otherwise. */
export async function turnOn(me: number): Promise<Push> {
  if ((await Notification.requestPermission()) !== "granted") return pushState(me);
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe(); // one with the key of another server would be in the way
  const { key } = await call("push.key", {});
  await tell(await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  keep(WHOSE, String(me));
  return "on";
}

export async function turnOff(): Promise<Push> {
  const sub = await subscription();
  if (sub) await call("push.unsubscribe", { endpoint: sub.endpoint });
  await sub?.unsubscribe();
  keep(WHOSE, "");
  return "off";
}

/** Around every page that needs a sign-in, once. A press on a notification leads this page to its message, without a reload. */
export function useWorker(me: number) {
  const navigate = useNavigate();
  const heard = useEffectEvent(({ data }: MessageEvent<{ type: string; url: string }>) => { if (data.type === "open") navigate(data.url); });
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return; // plain HTTP that is not localhost
    const { serviceWorker } = navigator, hear = (event: MessageEvent) => heard(event);
    const start = async () => {
      await serviceWorker.register("/sw.js");
      // The session of before may have ended, and what the server knew of this browser with it.
      const sub = (await pushState(me)) === "on" && (await subscription());
      if (sub) await tell(sub);
    };
    serviceWorker.addEventListener("message", hear);
    start().catch(() => {}); // the app works without it, and the page of the notifications says how it is
    return () => serviceWorker.removeEventListener("message", hear);
  }, [me]);
}
