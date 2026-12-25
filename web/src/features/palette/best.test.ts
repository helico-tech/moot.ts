import { expect, test } from "bun:test";
import { fit } from "./best";

const plain = { contains: (text: string, wanted: string) => text.toLowerCase().includes(wanted), startsWith: (text: string, wanted: string) => text.toLowerCase().startsWith(wanted) };

test.each<[string[], string, number | undefined]>([
  [["Mia Larsen", "mia"], "mi", 0],
  [["Mia Larsen", "mia"], "la", 1],
  [["Maximiliane von Hohenberg-Lichtenstein"], "licht", 1],
  [["summer-fair-2025"], "20", 1],
  [["Tom Becker", "tom"], "eck", 2],
  [["Tom Becker", "tom"], "x", undefined],
])("%p for “%s”", (names, wanted, best) => {
  expect(fit(names, wanted, plain)).toBe(best);
});
