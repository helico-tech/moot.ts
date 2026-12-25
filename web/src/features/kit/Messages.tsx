import type { ReactNode } from "react";
import { Outlet, Route, Routes } from "react-router";
import type { Schema } from "@/api/client";
import type { Boot } from "@/api/events";
import type { Message as Of } from "@/api/messages";
import { useBoot } from "@/app/boot";
import type { Face } from "@/components/ui/avatar";
import { Composer } from "@/features/composer/Composer";
import { DayLine } from "@/features/conversation/DayLine";
import { Message, type Sending } from "@/features/conversation/Message";
import { useWhere } from "@/features/conversation/where";
import { Section } from "./parts";
import { aiko, bot, broken, jonas, lee, lucia, maximiliane, mia, omar, pictured, pictured2, sam } from "./people";

const AT = 1_773_325_800_000, MINUTE = 60_000, CHANNEL = 1;

const user = (face: Face): Schema<"User"> => ({ kind: "human", avatar_url: null, ...face, handle: face.name.split(" ")[0]!.toLowerCase(), role: "member", status: "", created_at: 0, deactivated_at: null });
const channel: Schema<"Channel"> = {
  id: CHANNEL, kind: "public", name: "workshop", topic: "", created_by: mia.id, created_at: 0, archived_at: null, member_count: 10, member_ids: null, last_message_id: 1, last_message_at: AT,
  me: { channel_id: CHANNEL, last_read_id: 1, notify: null, unread_count: 0, mention_count: 0, unread_thread_ids: [], counted_to: 1 },
};
const boot: Boot = {
  me: { user: user(pictured), notify: "mentions" }, workspace: { name: "Harbour Bikes", general_id: CHANNEL, created_at: 0 }, active_user_ids: [], channels: [channel],
  users: [pictured, pictured2, broken, jonas, aiko, sam, lucia, omar, lee, maximiliane, bot].map(user), seq: 1, version: "0.1.0", max_message: 8000, max_upload: 100 << 20,
};

let last = 0;
const message = (author: Face, text: string, more: Partial<Of> = {}): Of => ({
  id: ++last, channel_id: CHANNEL, user_id: author.id, text, thread_id: null, nonce: null, created_at: AT, edited_at: null, deleted_at: null, reply_count: 0, last_reply_at: null, reply_user_ids: [],
  files: [], reactions: [], mentions: [], notifies: [], ...more,
});
const file = (name: string, type: string, more: Partial<Schema<"File">> = {}): Schema<"File"> => ({
  id: ++last, user_id: jonas.id, message_id: 1, name, type, size: 482_000, width: null, height: null, url: "data:,", created_at: AT, ...more,
});
const picture = (name: string, width: number, height: number, colour: string) => file(name, "image/png", {
  width, height, url: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><path fill="${colour}" d="M0 0h${width}v${height}H0z"/></svg>`)}`,
});

const MARKS = `# A heading
**Bold**, _italic_, ~~struck~~, \`code\` and [a link](https://racks.example.com/front). #workshop, :tada:

1. Take the light off.
2. Put the rack on.

- [x] Fits the big bike
- [ ] Fits the small one

> I sat on it.

| Size | For |
|---|---|
| S | 26 inch |

\`\`\`
FRONT RACK  L
\`\`\``;

type Kind = { of: Of; joined?: boolean; lit?: boolean; news?: boolean; sending?: Sending };
const nothing = () => {};
const KINDS: [string, Kind[]][] = [
  ["Text", [
    { of: message(broken, "The first of a group has a face, a name and a time.") },
    { of: message(broken, "The next one does not.", { created_at: AT + MINUTE }), joined: true },
    { of: message(lucia, "The keys are at the counter.", { edited_at: AT + MINUTE }) },
    { of: message(maximiliane, MARKS) },
    { of: message(aiko, "前かごの写真を三枚撮りました。") },
    { of: message(omar, "السائق الجديد يصل غدًا في الساعة التاسعة صباحًا.") },
    { of: message(sam, "🎉🚲") },
    { of: message(bot, "**website** is live.") },
  ]],
  ["For you, and one you were led to", [
    { of: message(pictured2, "@mia can you be at the shop at five?", { mentions: [mia.id], notifies: [mia.id] }) },
    { of: message(lee, "A link leads here."), lit: true },
  ]],
  ["Not there yet", [
    { of: message(pictured, "Not taken by the server."), sending: { failed: "Not sent.", again: nothing, drop: nothing } },
  ]],
  ["Reactions and threads", [
    { of: message(jonas, "Lunch?", { reactions: [{ emoji: "🎉", user_ids: [mia.id, 2] }, { emoji: "👍", user_ids: [2, 3, 5] }] }) },
    { of: message(jonas, "Who has the van?", { reply_count: 3, last_reply_at: AT, reply_user_ids: [2, 3, 5] }) },
    { of: message(jonas, "And the trailer?", { reply_count: 1, last_reply_at: AT, reply_user_ids: [2] }), news: true },
    { of: message(jonas, "", { deleted_at: AT, reply_count: 2, last_reply_at: AT, reply_user_ids: [3, 8] }) },
  ]],
  ["Files", [
    { of: message(jonas, "One picture", { files: [picture("rack.png", 1600, 900, "#C9D6E8")] }) },
    { of: message(jonas, "", { files: [picture("one.png", 800, 800, "#C9D6E8"), picture("two.png", 600, 900, "#E8D6C9"), picture("three.png", 900, 600, "#D1E3CF")] }) },
    { of: message(jonas, "", { files: [file("Receipt for the front racks, February.pdf", "application/pdf"), file("gone.png", "image/png", { width: 100, height: 80, url: "data:image/png;base64,AAAA" })] }) },
  ]],
];

/** `/kit/messages`: every kind of message, reaction and file, and where one writes. */
export default function Messages() {
  return <Routes><Route element={<Outlet context={boot} />}><Route path="*" element={<Kinds />} /></Route></Routes>;
}

function Kinds() {
  const where = useWhere(channel, useBoot());
  return (
    <main className="mx-auto max-w-260 px-(--gutter) py-8">
      <h1 className="text-hero">Messages</h1>
      <p className="mt-1 text-muted-foreground">Every kind of message, reaction and file, and where one writes.</p>
      {KINDS.map(([title, kinds]) => (
        <Section key={title} title={title}>
          <Frame>{kinds.map(({ of, ...more }) => <Message key={of.id} message={of} where={where} stop {...more} />)}</Frame>
        </Section>
      ))}
      <Section title="Lines"><Frame><DayLine label="Today" /><DayLine fresh /><DayLine label="Today" fresh /></Frame></Section>
      <Section title="Composer"><Frame><Composer channel={channel} boot={boot} /></Frame></Section>
    </main>
  );
}

const Frame = ({ children }: { children: ReactNode }) => <div className="rounded-lg border py-3">{children}</div>;
