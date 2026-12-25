import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Outlet, Route, Routes } from "react-router";
import { CHANNELS } from "@/api/events";
import { isEmoji, Markdown } from "./markdown";

const users = [{ id: 1, handle: "mia", name: "Mia Larsen" }, { id: 2, handle: "anna", name: "Anna" }];
const boot = { me: { user: users[0] }, users, channels: [{ id: 7, name: "plans" }] };
const queries = new QueryClient();
queries.setQueryData(CHANNELS, [{ id: 9, name: "photography" }]);

const html = (node: ReactNode) => renderToStaticMarkup(
  <QueryClientProvider client={queries}>
    <MemoryRouter initialEntries={["/c/7"]}>
      <Routes><Route element={<Outlet context={boot} />}><Route path="/c/:channel" element={node} /></Route></Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);
/** What is in the box of the message, without the looks. */
const md = (text: string, more: { mentions?: number[]; dm?: boolean; after?: ReactNode } = {}) =>
  html(<Markdown text={text} {...more} />).replace(/ (class|tabindex|title|data-[\w-]+|id|aria-describedby)="[^"]*"/g, "").replace(/^<div dir="auto">|<\/div>$/g, "").replaceAll("\n", "");

test.each([
  ["**bold** _it_ ~~no~~", "<p><strong>bold</strong> <em>it</em> <del>no</del></p>"],
  ["one\ntwo\n\nthree", "<p>one<br/>two</p><p>three</p>"],
  ["# Big", "<p><strong>Big</strong></p>"],
  ["> said", "<blockquote><p>said</p></blockquote>"],
  ["- a\n- b", "<ul><li>a</li><li>b</li></ul>"],
  ["3. a", '<ol start="3"><li>a</li></ol>'],
  ["1. a\n2. b", "<ol><li>a</li><li>b</li></ol>"],
  ["98. a\n99. b", '<ol start="98"><li>a</li><li>b</li></ol>'],
  ["1986. a\n1987. b", '<ol start="1986" style="padding-inline-start:calc(28px + 2ch)"><li>a</li><li>b</li></ol>'],
  ["<div> and *more*", "<p>&lt;div&gt; and *more*</p>"],
  ["`x < y`", "<p><code>x &lt; y</code></p>"],
  ["- [x] done", '<ul><li><span role="img" aria-label="Done">☑</span> done</li></ul>'],
  ["| a |\n|---|\n| b |", "<div><table><thead><tr><th>a</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table></div>"],
  ["[moot](https://moot.example/a)", '<p><a href="https://moot.example/a" target="_blank" rel="noopener noreferrer">moot</a></p>'],
  ["www.moot.example", '<p><a href="http://www.moot.example" target="_blank" rel="noopener noreferrer">www.moot.example</a></p>'],
  ["![a cat](https://attacker.example/x.png)", '<p><a href="https://attacker.example/x.png" target="_blank" rel="noopener noreferrer">a cat</a></p>'],
  ["done :tada: :nothing: 10:30:20", '<p>done <span role="img" aria-label="tada">🎉</span> :nothing: 10:30:20</p>'],
  ["see #plans, #photography and #money", '<p>see <a href="/c/7">#plans</a>, <a href="/c/9">#photography</a> and #money</p>'],
])("%s", (text, expected) => {
  expect(md(text)).toBe(expected);
});

test("a name is a chip when the server says who it is, and nowhere in code", () => {
  const chip = '<a href="/c/7/u/2">@Anna</a>';
  expect(md("@Anna, look", { mentions: [2] })).toBe(`<p>${chip}, look</p>`);
  expect(md("(@Anna) and @ben", { mentions: [2] })).toBe(`<p>(${chip}) and @ben</p>`);
  expect(md("@Anna", { mentions: [] })).toBe("<p>@Anna</p>");
  expect(md("`@anna` a@anna.nl", { mentions: [2] })).not.toContain("/u/2");
  expect(md("@channel")).toBe("<p><span>@channel</span></p>");
  expect(md("@channel", { dm: true })).toBe("<p>@channel</p>");
});

test("what stands after the text is behind its last word, or below what is no paragraph", () => {
  expect(md("one", { after: <i>(edited)</i> })).toBe("<p>one<i>(edited)</i></p>");
  expect(md("<hr>", { after: <i>(edited)</i> })).toBe("<p>&lt;hr&gt;<i>(edited)</i></p>");
  expect(md("- one", { after: <i>(edited)</i> })).toBe("<ul><li>one</li></ul><p><i>(edited)</i></p>");
});

test("nothing that somebody types can run, and it shows as typed", () => {
  const hostile = [
    "<script>window.pwned=1</script>", "<img src=x onerror=window.pwned=1>", "[x](javascript:window.pwned=1)", "[x](JaVaScRiPt&colon;window.pwned=1)",
    "[x](data:text/html,<script>window.pwned=1</script>)", "[x](vbscript:x)", "![x](https://attacker.example/x.png)", "[x](//attacker.example)",
    '"><svg onload=window.pwned=1>', "${window.pwned=1}", "{{constructor.constructor('window.pwned=1')()}}", "\u202Egnp.exe", "@everyone</b></div></script>",
  ];
  for (const text of hostile) {
    const said = md(text);
    expect(said, text).not.toMatch(/<(script|img|svg|iframe|\/b)|<[^>]* on\w+=|href="(?!https?:|mailto:|\/c\/)/i);
    if (text.startsWith("<")) expect(said).toContain(text.replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
  }
});

test("the longest message of any mark is there within half a second", () => {
  for (const mark of ["*", "[", "[a](", "> ", "+ ", "1. ", "`", "**a", "- [ ] ", "|", "_a_ ", "<", "![", "~~", "#", "@a ", ":a:"]) {
    const from = performance.now();
    expect(md(mark.repeat(8000 / mark.length)).length, mark).toBeGreaterThan(100);
    expect(performance.now() - from, mark).toBeLessThan(500);
  }
});

test("one to three emoji are large, by name or as they are, and nothing else is", () => {
  expect(["🎉", "👍🏽 ❤️", " 🎉🎉🎉 ", ":tada:", "👩‍👩‍👧‍👦"].filter((text) => !isEmoji(text))).toEqual([]);
  expect(["🎉🎉🎉🎉", "ok 🎉", "12", "#", "", ":nothing:"].filter(isEmoji)).toEqual([]);
});
