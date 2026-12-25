import type { Nodes, Parents, PhrasingContent, Root } from "mdast";

/* Mentions in text, by the rules of the contract, section 6. The server decides who is meant; this is how the app finds the
   place of each name in a text, and who is meant while a message is on its way. */

const HANDLE = /(?<![\p{Alphabetic}\p{N}_@/.\\-])@([A-Za-z0-9._-]*[A-Za-z0-9])/gu;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** The text without its code. A block ends at a line of the same marks, at least as many; a run of backticks at the next run of the same length. */
function withoutCode(text: string) {
  let open: string | undefined;
  const lines = text.split("\n").map((line) => {
    const [, marks, rest = ""] = FENCE.exec(line) ?? [];
    if (open !== undefined) {
      if (marks?.startsWith(open) && !rest.trim()) open = undefined;
      return " ";
    }
    if (marks === undefined || (marks.startsWith("`") && rest.includes("`"))) return line; // that is code in a line
    open = marks;
    return " ";
  });
  return lines.join("\n").replace(/(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)/g, " ");
}

/** The handles that a text names, in lower case, each once. `channel` is everybody. */
export const mentionsIn = (text: string) => [...new Set([...withoutCode(text).matchAll(HANDLE)].map((m) => m[1]!.toLowerCase()))];

// @ada, #general, :tada: and a line break inside text. Not inside code or links: those are other nodes.
const TOKEN = new RegExp(`${HANDLE.source}|(?<![\\p{L}\\p{N}_/@#:&])(?:#([\\p{Ll}\\p{Lo}\\p{Lm}\\p{N}_-]+)|:([a-z0-9_+-]+):)|\\n`, "gu");

export type Token = "mention" | "channel" | "emoji" | "after";
const token = (kind: Token, value: string, source: string): PhrasingContent => ({
  type: "emphasis", // any parent of phrasing: hName decides the element
  data: { hName: "span", hProperties: { "data-token": kind, "data-value": value } },
  children: [{ type: "text", value: source }],
});

function split(text: string): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > at) out.push({ type: "text", value: text.slice(at, m.index) });
    if (m[0] === "\n") out.push({ type: "break" });
    else if (m[1]) out.push(token("mention", m[1].toLowerCase(), m[0]));
    else if (m[2]) out.push(token("channel", m[2], m[0]));
    else out.push(token("emoji", m[3]!, m[0]));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ type: "text", value: text.slice(at) });
  return out;
}

function walk(node: Nodes) {
  if (!("children" in node) || node.type === "link" || node.type === "linkReference") return;
  const parent = node as Parents;
  parent.children = parent.children.flatMap((child): Parents["children"] => {
    if (child.type === "text") return split(child.value);
    walk(child);
    return [child];
  }) as typeof parent.children;
}

/** A remark plugin: makes nodes of mentions, channels, emoji and single line breaks, and a paragraph of a block of HTML, which is text here. With `after`, one more behind the last word. */
export function remarkTokens({ after = false }: { after?: boolean } = {}) {
  return (tree: Root) => {
    walk(tree);
    tree.children = tree.children.map((child) => (child.type === "html" ? { type: "paragraph", children: [child] } : child));
    if (!after) return;
    const last = tree.children.at(-1), end = token("after", "", "");
    if (last?.type === "paragraph") last.children.push(end);
    else tree.children.push({ type: "paragraph", children: [end] });
  };
}
