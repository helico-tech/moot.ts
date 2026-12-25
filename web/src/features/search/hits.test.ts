import { expect, test } from "bun:test";
import { bits, partsOf, plain } from "./hits";

/** The text with what was found between [ and ]. */
const shown = (text: string, query: string) => bits(text, query).map(({ text, hit }) => (hit ? `[${text}]` : text)).join("");

test("a query is phrases and words", () => {
  expect(partsOf('deploy "on Friday" Été')).toEqual([{ words: ["deploy"], open: true }, { words: ["on", "friday"], open: false }, { words: ["ete"], open: true }]);
  expect(partsOf('say "hi')).toEqual([{ words: ["say"], open: true }, { words: ["hi"], open: true }]); // a lone quote is dropped
  for (const none of ["", '"', "* ( -", '""']) expect(partsOf(none), none).toEqual([]);
  expect(partsOf("a b c d e f g h i j k l")).toHaveLength(10);
});

test.each([
  ["The invoice for March", "invoice", "The [invoice] for March"],
  ["Deployment is done, deploy again", "deploy", "[Deployment] is done, [deploy] again"],
  ["Un ÉTÉ à Paris", "ete", "Un [ÉTÉ] à Paris"],
  ["on friday, not Friday on", '"on friday"', "[on] [friday], not Friday on"],
  ["fridays", '"friday"', "fridays"],
  ["Send an e-mail", "e-ma", "Send an [e]-[mail]"],
  ["see [the frame](https://x.example/frame) and **frame** `x`", "frame", "see the [frame] and [frame] x"],
  ["<script>alert(1)</script>", "script", "<[script]>alert(1)</[script]>"],
  ["nothing", "*", "nothing"],
])("%s, looking for %s", (text, query, marked) => {
  expect(shown(text, query)).toBe(marked);
});

test("a long message starts near what was found, at the start of a word", () => {
  const text = `${"lorem ipsum ".repeat(30)}frame and more`;
  expect(shown(text, "frame")).toMatch(/^…(lorem|ipsum) .{40,60}\[frame\] and more$/);
  expect(plain("# Title\n> quote\nand *more*")).toBe("Title quote and more");
});
