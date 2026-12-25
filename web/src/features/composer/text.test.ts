import { expect, test } from "bun:test";
import { askedAt, clean, counter, lengthOf, marked, namedAt } from "./text";

const asked = (text: string) => { const at = askedAt(text, text.length); return at && [at.kind, at.word, at.from]; };

test("the text is cleaned as the server does it", () => {
  expect(clean("\r\n  \n  hi\r\nthere \t\n\n")).toBe("  hi\nthere");
  expect(clean("a\u0000b\tc")).toBe("ab\tc");
  expect(clean(" \n ")).toBe("");
  expect(lengthOf("👍é")).toBe(2);
});

test("the counter comes 500 characters before the limit", () => {
  expect(counter(7499, 8000)).toBeUndefined();
  expect(counter(7500, 8000)).toBe("500 characters left");
  expect(counter(7999, 8000)).toBe("1 character left");
  expect(counter(8000, 8000)).toBe("0 characters left");
  expect(counter(8001, 8000)).toBe("1 character too long");
  expect(counter(8035, 8000)).toBe("35 characters too long");
});

test("a name is asked for at the start and after a space", () => {
  expect(asked("@")).toEqual(["@", "", 0]);
  expect(asked("hi @Be")).toEqual(["@", "Be", 3]);
  expect(asked("one\n#web")).toEqual(["#", "web", 4]);
  expect(asked("done :ta")).toEqual([":", "ta", 5]);
  for (const text of ["mail anna@be", "a#b", "# heading", ":t", "10:30", "@ben ", "", "`@be", "```\n@be"]) expect(asked(text), text).toBeUndefined();
  expect(asked("`code` @be")).toEqual(["@", "be", 7]);
  expect(askedAt("@ben and more", 3)).toEqual({ kind: "@", from: 0, word: "be" });
});

test("a short name in colons is an emoji, a time is not", () => {
  expect(namedAt("well done :tada:", 16)).toEqual({ name: "tada", from: 10 });
  expect(namedAt("(:+1:", 5)).toEqual({ name: "+1", from: 1 });
  expect(namedAt("at 10:30:", 9)).toBeUndefined();
  expect(namedAt("`:tada:", 7)).toBeUndefined();
});

test("a mark goes around the selection, and off again", () => {
  const on = marked("a big day", 2, 5, "**");
  expect(on).toEqual({ from: 2, to: 5, text: "**big**", select: [4, 7] });
  expect(marked("a **big** day", 4, 7, "**")).toEqual({ from: 2, to: 9, text: "big", select: [2, 5] });
  expect(marked("", 0, 0, "_")).toEqual({ from: 0, to: 0, text: "__", select: [1, 1] });
});
