/** The demo's pictures and other files, which `draw.ts` made, and what was said where. All of it goes into the compiled program. */
import jonas from "./jonas.png" with { type: "file" };
import mia from "./mia.png" with { type: "file" };
import priya from "./priya.png" with { type: "file" };
import tom from "./tom.png" with { type: "file" };
import drawings from "./frame-drawings.zip" with { type: "file" };
import firstWheel from "./my-first-wheel.png" with { type: "file" };
import insurance from "./insurance.pdf" with { type: "file" };
import rackFront from "./rack-front.png" with { type: "file" };
import rackLoaded from "./rack-loaded.png" with { type: "file" };
import rackSide from "./rack-side.png" with { type: "file" };
import rackTop from "./rack-top.png" with { type: "file" };
import seal from "./sad-seal.wav" with { type: "file" };
import stockList from "./stock-list-march.pdf" with { type: "file" };
import tandem from "./tandem-on-stand-one.png" with { type: "file" };
import wall from "./the-whole-wall.png" with { type: "file" };

import support from "./customer-support-and-warranty-claims-europe-2026.txt" with { type: "text" };
import deploys from "./deploys.txt" with { type: "text" };
import dmMaximiliane from "./dm-maximiliane-hohenberg.txt" with { type: "text" };
import dmNoor from "./dm-noor.txt" with { type: "text" };
import dmPriyaJonas from "./dm-priya-jonas.txt" with { type: "text" };
import dmTom from "./dm-tom.txt" with { type: "text" };
import general from "./general.txt" with { type: "text" };
import money from "./money.txt" with { type: "text" };
import photography from "./photography.txt" with { type: "text" };
import random from "./random.txt" with { type: "text" };
import summerFair from "./summer-fair-2025.txt" with { type: "text" };
import website from "./website.txt" with { type: "text" };
import workshop from "./workshop.txt" with { type: "text" };

export const FACES = { mia, tom, priya, jonas };
export const FILES: Record<string, string> = {
  "frame-drawings.zip": drawings, "insurance.pdf": insurance, "my-first-wheel.png": firstWheel, "rack-front.png": rackFront, "rack-loaded.png": rackLoaded, "rack-side.png": rackSide,
  "rack-top.png": rackTop, "sad-seal.wav": seal, "stock-list-march.pdf": stockList, "tandem-on-stand-one.png": tandem, "the-whole-wall.png": wall,
};
export const TALK: Record<string, string> = {
  general, workshop, website, deploys, random, money, photography, "customer-support-and-warranty-claims-europe-2026": support, "summer-fair-2025": summerFair,
};
/** What Mia and the others in it wrote to each other. */
export const DIRECT: { with: string[]; talk: string }[] = [
  { with: ["tom"], talk: dmTom }, { with: ["priya", "jonas"], talk: dmPriyaJonas }, { with: ["maximiliane-hohenberg"], talk: dmMaximiliane }, { with: ["noor"], talk: dmNoor },
];
