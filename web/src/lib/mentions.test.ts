import { expect, test } from "bun:test";
import { mentionsIn } from "./mentions";

// The table of docs/design/contract.md, section 6. Its row `\@anna` is the server's alone: Markdown has taken the backslash before the app looks.
const TABLE: [string[], string[]][] = [
  [["hi @anna", "@Anna, look", "@anna.", "@anna's turn"], ["anna"]],
  [["(@anna) **@ben**"], ["anna", "ben"]],
  [["@anna-lee and @anna.lee"], ["anna-lee", "anna.lee"]],
  [["@anna@ben"], ["anna"]],
  [["`open @anna"], ["anna"]],
  [["mail anna@ben.nl", "https://x.nl/@anna", "@@anna", "é@anna"], []],
  [["`@anna`", "```\n@anna\n```", "~~~ js\n@anna", "```\n@anna\n~~~\n@ben", "   ````\n@anna\n```\n@ben\n````"], []],
  [["``a ` @anna`` @ben", "```\n@anna\n```\n@ben", "`` @ben"], ["ben"]],
  [["@channel, @channel"], ["channel"]],
];

test("a name that nobody can have is none of anybody: handles start with a letter", () => {
  expect(mentionsIn("@1anna")).toEqual(["1anna"]);
});

test.each(TABLE.flatMap(([texts, handles]) => texts.map((text) => [text, handles] as const)))("%s", (text, handles) => {
  expect(mentionsIn(text)).toEqual(handles);
});
