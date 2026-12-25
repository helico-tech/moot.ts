import { expect, test } from "bun:test";
import { device, lastUsed } from "./words";

test("a browser has the name that people give it", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";
  for (const [said, name] of [
    ["Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", "Firefox on Linux"],
    [`${mac} Chrome/140.0.0.0 Safari/537.36`, "Chrome on Mac"],
    [`${mac} Chrome/140.0.0.0 Safari/537.36 Edg/140.0`, "Edge on Mac"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1", "Safari on iPhone"],
    ["Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36", "Chrome on Android"],
    ["curl/8.7.1", "A browser"],
    ["", "A browser"],
  ] as const) expect(device(said)).toBe(name);
});

test("a last use is told to the day", () => {
  const now = new Date(2026, 2, 12, 14, 30).getTime();
  expect(lastUsed(null, now)).toBe("Never used");
  expect(lastUsed(new Date(2026, 2, 12, 0, 5).getTime(), now)).toBe("Last used today");
  expect(lastUsed(new Date(2026, 2, 11, 23, 59).getTime(), now)).toBe("Last used yesterday");
  expect(lastUsed(new Date(2026, 2, 2).getTime(), now)).toBe("Last used 2\u00a0March");
});
