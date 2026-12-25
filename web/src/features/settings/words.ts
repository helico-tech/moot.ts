import { date, sameDay } from "@/lib/format";

/** "Last used today", "Last used 2 March": to the day, because the server notes it once an hour. */
export function lastUsed(at: number | null, now = Date.now()) {
  if (at === null) return "Never used";
  if (sameDay(at, now)) return "Last used today";
  const today = new Date(now), yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime();
  return `Last used ${sameDay(at, yesterday) ? "yesterday" : date(at, now)}`;
}

/** The first that fits counts: Edge says that it is Chrome too, and Chrome that it is Safari. */
const BROWSERS = [[/Edg(e|A|iOS)?\//, "Edge"], [/OPR\//, "Opera"], [/SamsungBrowser\//, "Samsung Internet"], [/(Firefox|FxiOS)\//, "Firefox"], [/(Chrome|CriOS)\//, "Chrome"], [/Safari\//, "Safari"]] as const;
const SYSTEMS = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Macintosh|Mac OS X/, "Mac"], [/CrOS/, "ChromeOS"], [/Linux/, "Linux"]] as const;

/** What a person calls the browser that says this of itself: "Firefox on Linux". */
export function device(userAgent: string) {
  const find = (names: typeof BROWSERS | typeof SYSTEMS) => names.find(([mark]) => mark.test(userAgent))?.[1];
  const browser = find(BROWSERS) ?? "A browser", system = find(SYSTEMS);
  return system ? `${browser} on ${system}` : browser;
}
