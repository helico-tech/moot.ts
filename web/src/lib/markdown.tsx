import { useQuery } from "@tanstack/react-query";
import { type ComponentProps, createContext, memo, type ReactNode, use, useLayoutEffect, useMemo, useRef, useState } from "react";
import Parsed, { type Components } from "react-markdown";
import { Link, useParams } from "react-router";
import remarkGfm from "remark-gfm";
import { useBoot } from "@/app/boot";
import { CopyIcon } from "@/components/ui/copy-icon";
import { Tooltip } from "@/components/ui/tooltip";
import { channelList } from "@/features/conversation/channels";
import { emojiNames } from "./emoji-names" with { type: "macro" };
import { remarkTokens, type Token } from "./mentions";
import { InTab } from "./tab";
import { cn } from "./utils";

const nameToEmoji = JSON.parse(emojiNames()) as Record<string, string>;

type Said = {
  /** Who the server says is named in it. */
  mentions: number[];
  /** `@channel` is nothing in a direct message. */
  dm: boolean;
  after: ReactNode;
  /** The message it is the text of: closing a profile that was opened from it leads back there. */
  message?: number;
};
const Said = createContext<Said>({ mentions: [], dm: false, after: null });

const CHIP = "rounded-sm px-1 font-medium";
const LINK = "text-link underline decoration-1 underline-offset-2";

function Mention({ handle, children }: { handle: string; children: ReactNode }) {
  const { mentions, dm, message } = use(Said), tab = use(InTab), { users, me } = useBoot(), at = useParams().channel;
  if (handle === "channel") return dm ? children : <span className={cn(CHIP, "bg-brand-soft text-link group-data-for-me/message:bg-background")}>{children}</span>;
  const user = users.find((one) => one.handle === handle && mentions.includes(one.id));
  if (!user) return children;
  const mine = user.id === me.user.id;
  return (
    <Tooltip text={user.name}>
      <Link
        to={`/c/${at}/u/${user.id}`}
        state={{ from: `/c/${at}`, message }}
        tabIndex={tab}
        className={cn(CHIP, mine ? "bg-primary text-primary-foreground" : "bg-brand-soft text-link group-data-for-me/message:bg-background")}
      >
        {children}
      </Link>
    </Tooltip>
  );
}

function ToChannel({ name, children }: { name: string; children: ReactNode }) {
  const { channels } = useBoot(), tab = use(InTab), mine = channels.find((channel) => channel.name === name);
  const { data } = useQuery({ ...channelList, enabled: !mine, staleTime: 60_000 });
  const to = mine ?? data?.find((channel) => channel.name === name);
  return to ? <Link to={`/c/${to.id}`} tabIndex={tab} className={LINK}>{children}</Link> : children;
}

/** The text of what is in a link, to compare with its address. */
type Node = { type: string; value?: string; children?: Node[] };
const words = (node: Node | undefined): string => node?.value ?? node?.children?.map(words).join("") ?? "";

function To({ href, text, children }: { href: string | undefined; text: string; children: ReactNode }) {
  const tab = use(InTab);
  if (!href) return children;
  const here = `${globalThis.location?.origin}/`, title = [href, href.replace(/^(mailto:|https?:\/\/)/, "")].includes(text) ? undefined : href;
  // Files are no page of the app.
  if (href.startsWith(here) && !/^(files|api)\//.test(href.slice(here.length))) return <Link to={href.slice(here.length - 1)} title={title} tabIndex={tab} className={LINK}>{children}</Link>;
  return <a href={href} title={title} tabIndex={tab} target="_blank" rel="noopener noreferrer" className={LINK}>{children}</a>;
}

function Block({ children }: { children?: ReactNode }) {
  const box = useRef<HTMLPreElement>(null), [wide, setWide] = useState(false);
  useLayoutEffect(() => setWide(box.current!.scrollWidth > box.current!.clientWidth), [children]);
  return (
    <div className="group/code relative max-w-200">
      <pre ref={box} dir="ltr" {...(wide && { role: "group", "aria-label": "Code", tabIndex: 0 })} className="overflow-x-auto rounded-lg border bg-code px-3 py-2 font-mono text-code max-sm:py-3 [&_code]:whitespace-pre">{children}</pre>
      <CopyIcon
        label="Copy code"
        text={() => box.current!.textContent.replace(/\n$/, "")}
        tabIndex={use(InTab)}
        className="absolute top-1 right-1 bg-code max-sm:top-px max-sm:right-px sm:opacity-0 sm:group-hover/code:opacity-100 sm:focus-visible:opacity-100"
      />
    </div>
  );
}

const strong = ({ children }: { children?: ReactNode }) => <p><strong>{children}</strong></p>;

const components: Components = {
  a: ({ node, href, children }) => <To href={href} text={words(node as Node)}>{children}</To>,
  // Pictures in the text would make every reader's browser call a stranger's server.
  img: ({ src, alt }) => <To href={typeof src === "string" ? src : undefined} text={alt ?? ""}>{alt || src || "Picture"}</To>,
  // The box of a task is a picture of its state here, and no control.
  input: ({ checked }) => <span role="img" aria-label={checked ? "Done" : "To do"} className="mr-1">{checked ? "☑" : "☐"}</span>,
  pre: ({ children }) => <Block>{children}</Block>,
  table: ({ children }) => <div className="max-w-200 overflow-x-auto"><table>{children}</table></div>,
  // The numbers stand in the indent, which has room for two digits.
  ol: ({ node, ...props }) => {
    const last = (props.start ?? 1) + (node?.children.filter((child) => child.type === "element").length ?? 0) - 1, more = String(last).length - 2;
    return <ol {...props} style={more > 0 ? { paddingInlineStart: `calc(28px + ${more}ch)` } : undefined} />;
  },
  // The headings of the page are those of the app.
  h1: strong, h2: strong, h3: strong, h4: strong, h5: strong, h6: strong,
  span: ({ node: _, ...props }) => {
    const { "data-token": kind, "data-value": value = "", children } = props as ComponentProps<"span"> & { "data-token"?: Token; "data-value"?: string };
    if (kind === "mention") return <Mention handle={value}>{children}</Mention>;
    if (kind === "channel") return <ToChannel name={value}>{children}</ToChannel>;
    if (kind === "emoji") return Object.hasOwn(nameToEmoji, value) ? <span role="img" aria-label={value}>{nameToEmoji[value]}</span> : children;
    return kind === "after" ? <After /> : <span>{children}</span>;
  },
};
const After = () => use(Said).after;

/** Anything but a web or mail address is no link. Relative ones too: "[x](/setup)" is text. */
const urlTransform = (url: string) => (/^(https?:\/\/|mailto:)/i.test(url) ? url : "");

// The parser calls itself for each level: 4,000 "> " in a row end the stack, 8,000 characters of "+ " take 1.2 s first. Nobody writes 30 levels.
const TOO_DEEP = /(?:(?:>|[-+*][ \t]|\d+[.)][ \t])[ \t]*){30}|[*_~]{100}|(?:!?\[(?:[^\]\n]?\]\()?){100}/;

function render(text: string, after: boolean): ReactNode {
  if (!TOO_DEEP.test(text)) {
    try {
      // Called as a function, so that the `catch` sees what goes wrong in it. It has no hooks.
      return Parsed({ remarkPlugins: [remarkGfm, [remarkTokens, { after }]], components, urlTransform, children: text });
    } catch { /* still too deep: one message must not take the conversation down */ }
  }
  return <p className="whitespace-pre-wrap">{text}{after && <After />}</p>;
}

const ONLY_EMOJI = /^(?:\p{RGI_Emoji}\s*){1,3}$/v;
/** Whether it is a few emoji and nothing else. They are drawn large. */
export const isEmoji = (text: string) => text.length < 200 && ONLY_EMOJI.test(text.trim().replace(/:([a-z0-9_+-]+):/g, (all, name: string) => (Object.hasOwn(nameToEmoji, name) ? nameToEmoji[name]! : all)));

type Props = Partial<Said> & { text: string; className?: string };
const NOBODY: number[] = [];

/** What somebody wrote, as Markdown. HTML in it is shown as the letters it is: there is no rehype-raw here, and there must never be. */
export const Markdown = memo(function Markdown({ text, mentions = NOBODY, dm = false, after = null, message, className }: Props) {
  const more = after !== null, parsed = useMemo(() => render(text, more), [text, more]);
  const said = useMemo(() => ({ mentions, dm, after, message }), [mentions, dm, after, message]);
  return (
    <div data-slot="message-text" dir="auto" className={cn("message-text", "text-base", className)}>
      <Said value={said}>{isEmoji(text) ? <div data-slot="message-emoji" className="text-[1.75rem] leading-9">{parsed}</div> : parsed}</Said>
    </div>
  );
});
