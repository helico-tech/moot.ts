/** Draws the demo's pictures and makes its other files, once: `bun src/server/demo/draw.ts`. What it writes is kept beside it. */
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";

type Point = readonly [x: number, y: number];
type Shape = { box: [x0: number, y0: number, x1: number, y1: number]; /** How far a point is outside; below 0 it is inside. */ far: (x: number, y: number) => number };
const circle = (x: number, y: number, r: number): Shape => ({ box: [x - r, y - r, x + r, y + r], far: (a, b) => Math.hypot(a - x, b - y) - r });
/** A circle that is not filled. `from` and `to` in turns, clockwise from the right, leave a part of it. */
const ring = (x: number, y: number, r: number, w: number, from = 0, to = 1): Shape => ({
  box: [x - r - w, y - r - w, x + r + w, y + r + w],
  far: (a, b) => {
    const turn = (Math.atan2(b - y, a - x) / (2 * Math.PI) + 1) % 1, ends = [from, to].map((t) => Math.hypot(a - x - r * Math.cos(t * 2 * Math.PI), b - y - r * Math.sin(t * 2 * Math.PI)));
    return ((turn >= from && turn <= to) || (to > 1 && turn <= to - 1) ? Math.abs(Math.hypot(a - x, b - y) - r) : Math.min(...ends)) - w / 2;
  },
});
const line = ([x0, y0]: Point, [x1, y1]: Point, w: number): Shape => {
  const dx = x1 - x0, dy = y1 - y0, long = dx * dx + dy * dy || 1, r = w / 2;
  return {
    box: [Math.min(x0, x1) - r, Math.min(y0, y1) - r, Math.max(x0, x1) + r, Math.max(y0, y1) + r],
    far: (a, b) => { const t = Math.max(0, Math.min(1, ((a - x0) * dx + (b - y0) * dy) / long)); return Math.hypot(a - x0 - t * dx, b - y0 - t * dy) - r; },
  };
};
const rect = (x: number, y: number, w: number, h: number, r = 0): Shape => ({
  box: [x, y, x + w, y + h],
  far: (a, b) => { const dx = Math.abs(a - x - w / 2) - w / 2 + r, dy = Math.abs(b - y - h / 2) - h / 2 + r; return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r; },
});
const shape = (...points: Point[]): Shape => {
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y), sides = points.map((p, i) => [p, points[(i + 1) % points.length]!] as const), edges = sides.map(([p, q]) => line(p, q, 0));
  return {
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    far: (a, b) => {
      const inside = sides.filter(([[x0, y0], [x1, y1]]) => (y0 > b) !== (y1 > b) && a < ((x1 - x0) * (b - y0)) / (y1 - y0) + x0).length % 2 === 1;
      return Math.min(...edges.map((edge) => edge.far(a, b))) * (inside ? -1 : 1);
    },
  };
};

class Picture {
  readonly width: number;
  readonly height: number;
  readonly #rgb: Float32Array;
  constructor(width: number, height: number, colour: string) { this.width = width; this.height = height; this.#rgb = new Float32Array(width * height * 3); this.fill(colour, rect(-1, -1, width + 2, height + 2)); }
  fill(colour: string, ...shapes: Shape[]) {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)) as [number, number, number];
    for (const { box: [x0, y0, x1, y1], far } of shapes) {
      for (let y = Math.max(0, Math.floor(y0) - 1); y < Math.min(this.height, y1 + 2); y++) {
        for (let x = Math.max(0, Math.floor(x0) - 1); x < Math.min(this.width, x1 + 2); x++) {
          const much = Math.max(0, Math.min(1, 0.5 - far(x + 0.5, y + 0.5))), at = (y * this.width + x) * 3;
          if (much) [r, g, b].forEach((to, i) => { this.#rgb[at + i]! += (to - this.#rgb[at + i]!) * much; });
        }
      }
    }
    return this;
  }
  png() {
    const row = this.width * 3, raw = Buffer.alloc((row + 1) * this.height), rgb = Uint8Array.from(this.#rgb, (v) => Math.min(255, Math.round(v / 4) * 4));
    for (let y = 0; y < this.height; y++) raw.set(rgb.subarray(y * row, (y + 1) * row), y * (row + 1) + 1); // no filter: flat colours pack best as they are
    const chunk = (type: string, data: Uint8Array) => {
      const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
      size.writeUInt32BE(data.length);
      sum.writeUInt32BE(crc32(body));
      return Buffer.concat([size, body, sum]);
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(this.width, 0);
    head.writeUInt32BE(this.height, 4);
    head.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9, memLevel: 9 })), chunk("IEND", Buffer.alloc(0))]);
  }
}

const DARK = "#26323a", STEEL = "#aab7bd", WALL = "#e9dfcf", FLOOR = "#b9a58a", WOOD = "#a87947", RED = "#c8483a", BLUE = "#2f6f9f", GREEN = "#3f8a62", YELLOW = "#e3ad3b", TYRE = "#2b2b2f";

function wheel(to: Picture, x: number, y: number, r: number, spokes = 16) {
  for (let i = 0; i < spokes; i++) { const a = (i / spokes) * 2 * Math.PI; to.fill("#8c999f", line([x, y], [x + r * Math.cos(a), y + r * Math.sin(a)], Math.max(1.2, r / 90))); }
  to.fill(TYRE, ring(x, y, r, r * 0.11)).fill(STEEL, ring(x, y, r * 0.9, r * 0.05), circle(x, y, r * 0.09));
}
/** A tandem, from the left: back wheel, two seats, two handlebars. `s` is the radius of a wheel. */
function tandem(to: Picture, x: number, y: number, s: number, colour: string) {
  const at = (a: number, b: number): Point => [x + a * s, y + b * s], w = s * 0.12, end = at(4.6, 0);
  wheel(to, x, y, s);
  wheel(to, ...end, s);
  const back = at(0, 0), one = at(1.05, 0.2), two = at(2.75, 0.2), seat = at(0.75, -1.05), middle = at(2.4, -1.05), head = at(4.05, -1.15);
  to.fill(colour, line(back, one, w), line(one, two, w), line(back, seat, w * 0.8), line(one, seat, w), line(two, middle, w), line(seat, head, w), line(two, head, w), line(one, middle, w * 0.8), line(head, end, w));
  for (const post of [seat, middle]) to.fill(STEEL, line(post, [post[0] - s * 0.08, post[1] - s * 0.3], w * 0.6)).fill(DARK, line([post[0] - s * 0.35, post[1] - s * 0.33], [post[0] + s * 0.2, post[1] - s * 0.3], w * 1.3));
  for (const [a, b] of [at(2.55, -1.6), at(3.95, -1.6)]) to.fill(DARK, line([a, b], [a + s * 0.3, b - s * 0.05], w * 0.7), line([a + s * 0.3, b - s * 0.05], [a + s * 0.4, b + s * 0.15], w * 0.7));
  to.fill(STEEL, line(at(2.42, -1.05), at(2.6, -1.6), w * 0.5), line(head, at(4, -1.6), w * 0.6));
  for (const [a, b] of [one, two]) to.fill(DARK, ring(a, b, s * 0.2, w * 0.5), line([a, b], [a + s * 0.25, b + s * 0.25], w * 0.5));
}
/** One of the shop's own: the box is in front. */
function cargo(to: Picture, x: number, y: number, s: number, colour: string) {
  const at = (a: number, b: number): Point => [x + a * s, y + b * s], w = s * 0.13, small = s * 0.75, front: Point = [x + 5 * s, y + s - small];
  wheel(to, x, y, s, 14);
  wheel(to, ...front, small, 12);
  to.fill(colour, line(at(0, 0), at(1.1, 0.2), w), line(at(0, 0), at(0.7, -1), w * 0.8), line(at(1.1, 0.2), at(0.7, -1.2), w), line(at(1.1, 0.2), at(4.2, 0.35), w), line(at(1.1, 0.2), at(1.9, -1.1), w), line(at(4.2, 0.35), front, w), line(at(0.72, -0.9), at(1.85, -0.9), w));
  to.fill(WOOD, shape(at(2.05, -0.75), at(4.35, -0.75), at(4.1, 0.25), at(2.2, 0.25))).fill("#8a6036", line(at(2.1, -0.4), at(4.27, -0.4), 2), line(at(2.15, -0.05), at(4.18, -0.05), 2));
  to.fill(DARK, line(at(0.35, -1.3), at(0.95, -1.25), w * 1.2), line(at(1.9, -1.1), at(1.75, -1.65), w * 0.6), line(at(1.75, -1.65), at(1.45, -1.65), w * 0.7), ring(...at(1.1, 0.2), s * 0.2, w * 0.5));
}
/** The new rack: a floor of tubes, and an edge that keeps the crate on. */
function rack(to: Picture, x: number, y: number, w: number, d: number) {
  for (let i = 0; i <= 5; i++) to.fill(DARK, line([x + (w * i) / 5, y], [x + (w * i) / 5 + d * 0.5, y - d], 12));
  to.fill(DARK, line([x, y], [x + w, y], 18), line([x + d * 0.5, y - d], [x + w + d * 0.5, y - d], 18), line([x + d * 0.5, y - d], [x + d * 0.5, y - d - 90], 14), line([x + w + d * 0.5, y - d], [x + w + d * 0.5, y - d - 90], 14), line([x + d * 0.5, y - d - 90], [x + w + d * 0.5, y - d - 90], 16));
}
const room = (width: number, height: number, floor: number, wall = WALL) => new Picture(width, height, wall).fill(FLOOR, rect(0, floor, width, height)).fill("#a08c72", rect(0, floor, width, 6));

function onTheStand() {
  const to = room(1600, 900, 740);
  to.fill("#d8ccb8", rect(90, 90, 330, 250, 8)).fill("#bcd9e6", rect(108, 108, 294, 214)).fill("#d8ccb8", rect(248, 100, 14, 230));
  for (let i = 0; i < 5; i++) to.fill([RED, BLUE, YELLOW, GREEN, STEEL][i]!, line([1180 + i * 70, 120], [1180 + i * 70, 200 + (i % 3) * 30], 20)).fill(DARK, circle(1180 + i * 70, 112, 9));
  to.fill(STEEL, line([800, 430], [800, 800], 26), line([640, 806], [960, 806], 24)).fill(DARK, rect(772, 440, 56, 60, 10));
  tandem(to, 360, 590, 172, RED);
  return to.fill(WOOD, rect(60, 680, 150, 110, 6)).fill("#8a6036", rect(60, 714, 150, 5), rect(60, 750, 150, 5));
}
function firstWheel() {
  const to = room(900, 1600, 1380, "#d9e4e4");
  to.fill("#c4d2d2", rect(80, 90, 740, 24), rect(80, 1180, 740, 24));
  to.fill(DARK, line([450, 660], [450, 1440], 34), line([270, 1450], [630, 1450], 38));
  wheel(to, 450, 620, 350, 32);
  return to.fill(RED, line([395, 660], [395, 960], 26), line([505, 660], [505, 960], 26), rect(380, 940, 140, 44, 12)).fill(YELLOW, rect(610, 1020, 170, 96, 8)).fill(DARK, line([636, 1052], [752, 1052], 7), line([636, 1080], [716, 1080], 7));
}
/** 4000 by 300: all of the wall. */
function wall() {
  const to = room(4000, 300, 268, "#dfd3bd"), colours = [RED, BLUE, GREEN, YELLOW, DARK];
  for (let x = 40; x < 4000; x += 40) for (let y = 30; y < 250; y += 40) to.fill("#c9bba2", circle(x, y, 3));
  for (let i = 0; i < 40; i++) {
    const x = 60 + i * 99, colour = colours[(i * 3) % 5]!, kind = i % 8;
    if (kind === 0) wheel(to, x + 20, 130, 82);
    else if (kind === 2) to.fill(STEEL, line([x, 70], [x, 200], 14), ring(x, 58, 16, 11, 0.85, 1.65), ring(x, 214, 13, 10));
    else if (kind === 3) to.fill(colour, line([x, 60], [x, 130], 24)).fill(STEEL, line([x, 140], [x, 220], 8));
    else if (kind === 4) to.fill(WOOD, line([x, 90], [x, 220], 14)).fill(DARK, rect(x - 38, 58, 76, 34, 6));
    else if (kind === 5) to.fill(colour, line([x - 16, 130], [x - 6, 226], 13), line([x + 16, 130], [x + 6, 226], 13)).fill(STEEL, line([x - 14, 126], [x + 8, 66], 12), line([x + 14, 126], [x - 8, 66], 12));
    else if (kind === 6) to.fill(TYRE, ring(x, 134, 56, 14)).fill(colour, ring(x, 134, 38, 9));
    else if (kind === 7) to.fill("#b08d5f", rect(x - 40, 176, 86, 12, 3)).fill(colour, rect(x - 32, 118, 28, 58, 5)).fill(YELLOW, rect(x + 6, 134, 26, 42, 5));
  }
  return to;
}
function rackFront() {
  const to = new Picture(1200, 900, "#dce7ea").fill("#c7d5d9", rect(0, 720, 1200, 180));
  to.fill(TYRE, rect(560, 470, 80, 400, 40)).fill(BLUE, line([530, 480], [530, 800], 30), line([670, 480], [670, 800], 30), line([530, 470], [670, 470], 34));
  rack(to, 280, 440, 520, 150);
  return to.fill(YELLOW, circle(600, 470, 46)).fill("#fff3cf", circle(600, 470, 32));
}
function rackSide() {
  const to = new Picture(1200, 900, "#f0e4d4").fill("#d9c8b0", rect(0, 760, 1200, 140));
  wheel(to, 700, 620, 210, 24);
  to.fill(BLUE, line([470, 190], [700, 620], 34), line([470, 190], [180, 330], 34)).fill(DARK, line([455, 160], [560, 130], 28), line([560, 350], [960, 350], 22), line([960, 350], [990, 250], 18), line([600, 350], [660, 540], 14), line([540, 340], [580, 350], 26));
  return to.fill(STEEL, ...[[600, 350], [660, 540], [560, 350], [900, 350]].map(([x, y]) => circle(x!, y!, 13)));
}
function rackTop() {
  const to = new Picture(900, 1200, "#e6e1ee");
  for (let i = 0; i <= 6; i++) to.fill(DARK, line([210 + i * 80, 260], [210 + i * 80, 800], 14));
  to.fill(DARK, line([210, 260], [690, 260], 22), line([210, 800], [690, 800], 22), line([210, 260], [210, 800], 22), line([690, 260], [690, 800], 22));
  return to.fill(BLUE, line([450, 700], [450, 1200], 46)).fill(DARK, line([190, 960], [710, 960], 34)).fill(STEEL, ...[[290, 330], [610, 330], [290, 730], [610, 730]].map(([x, y]) => circle(x!, y!, 20)));
}
function rackLoaded() {
  const to = room(1200, 800, 700, "#cfe0d4");
  cargo(to, 300, 560, 140, GREEN);
  to.fill(DARK, line([930, 420], [1130, 420], 14), line([1130, 420], [1142, 360], 12), line([960, 420], [990, 590], 10));
  return to.fill(WOOD, rect(940, 312, 178, 100, 6)).fill("#8a6036", rect(940, 342, 178, 5), rect(940, 374, 178, 5)).fill(RED, circle(980, 300, 26), circle(1030, 292, 28), circle(1080, 300, 25));
}

type Face = { back: string; skin: string; hair: string; shirt: string; style: "long" | "short" | "bun" | "beard"; glasses?: boolean };
function face({ back, skin, hair, shirt, style, glasses }: Face) {
  const to = new Picture(256, 256, back);
  if (style === "long") to.fill(hair, rect(62, 58, 132, 150, 60));
  if (style === "bun") to.fill(hair, circle(128, 34, 26));
  to.fill(shirt, rect(40, 200, 176, 120, 60)).fill(skin, rect(108, 160, 40, 60, 18), circle(128, 118, 56));
  if (style === "beard") to.fill(hair, ring(128, 122, 46, 24, 0.03, 0.47)).fill(skin, rect(92, 96, 72, 42, 18));
  to.fill(hair, ring(128, 112, 50, 30, 0.53, 0.97));
  if (style === "long") to.fill(hair, line([80, 104], [74, 190], 26), line([176, 104], [182, 190], 26));
  to.fill(DARK, circle(107, 118, 6), circle(149, 118, 6), ring(128, 132, 20, 6, 0.1, 0.4));
  if (glasses) to.fill(DARK, ring(107, 118, 17, 5), ring(149, 118, 17, 5), line([124, 116], [132, 116], 5));
  return to;
}

/** One page of text, in Helvetica, which every reader has. */
function pdf(lines: string[]) {
  const text = `BT /F1 22 Tf 72 760 Td 26 TL (${lines[0]}) Tj T* /F1 12 Tf 18 TL ${lines.slice(1).map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) '`).join(" ")} ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const at = objects.map((object, i) => { const from = out.length; out += `${i + 1} 0 obj\n${object}\nendobj\n`; return from; });
  return Buffer.from(`${out}xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`);
}
/** Files as they are, not packed: a zip can do that. */
function zip(files: Record<string, string>) {
  const bodies: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text), both = Buffer.alloc(26); // what stands in both headers: version, flags, method, time, date (2026-03-10), sum, sizes, length of the name
    both.writeUInt16LE(20, 0);
    both.writeUInt16LE(23658, 8);
    both.writeUInt32LE(crc32(body), 10);
    both.writeUInt32LE(body.length, 14);
    both.writeUInt32LE(body.length, 18);
    both.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), both, Buffer.from(name), body]);
    list.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00"), both, place, Buffer.from(name)]));
    bodies.push(local);
    at += local.length;
  }
  const end = Buffer.alloc(18), dir = Buffer.concat(list);
  for (const n of [4, 6]) end.writeUInt16LE(list.length, n);
  end.writeUInt32LE(dir.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...bodies, dir, Buffer.from("PK\x05\x06"), end]);
}
/** The compressor, like a sad seal: two howls that fall. 8 bits, 8000 a second. */
function howl() {
  const rate = 8000, sound = Buffer.alloc(rate * 2.4), head = Buffer.alloc(44);
  let phase = 0;
  for (let i = 0; i < sound.length; i++) {
    const t = (i / rate) % 1.2, loud = t < 0.95 ? Math.sin((Math.PI * t) / 0.95) ** 0.6 : 0;
    phase += (2 * Math.PI * (330 - 130 * t + 9 * Math.sin(t * 38))) / rate;
    sound[i] = Math.round(128 + 80 * loud * (0.7 * Math.sin(phase) + 0.3 * Math.sin(2 * phase)));
  }
  head.write("RIFF", 0); head.writeUInt32LE(36 + sound.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34); head.write("data", 36); head.writeUInt32LE(sound.length, 40);
  return Buffer.concat([head, sound]);
}

const all: Record<string, Uint8Array> = {
  "mia.png": face({ back: "#f3c9a5", skin: "#f1c7a3", hair: "#8a4b2a", shirt: BLUE, style: "long" }).png(),
  "tom.png": face({ back: "#a9cbbf", skin: "#eebf98", hair: "#4a3527", shirt: RED, style: "beard" }).png(),
  "priya.png": face({ back: "#cdbfe3", skin: "#b9805a", hair: "#231d22", shirt: YELLOW, style: "bun" }).png(),
  "jonas.png": face({ back: "#b7d0e6", skin: "#f3cfb1", hair: "#d0a14e", shirt: GREEN, style: "short", glasses: true }).png(),
  "tandem-on-stand-one.png": onTheStand().png(), "my-first-wheel.png": firstWheel().png(), "the-whole-wall.png": wall().png(),
  "rack-front.png": rackFront().png(), "rack-side.png": rackSide().png(), "rack-top.png": rackTop().png(), "rack-loaded.png": rackLoaded().png(),
  "stock-list-march.pdf": pdf(["Stock list, March 2026", "", "Brake pads: 40", "28 inch tubes: 60", "Small front lights: 0, next month", "Front racks, size S: 2", "Front racks, size L: 4", "Bells: 212", "", "Counted by Omar, on paper."]),
  "insurance.pdf": pdf(["Two stolen bikes", "", "Frame HB-300-0418, blue, stolen in January 2026", "Frame HB-200-0388, green, stolen in January 2026", "", "All forms are signed. They say two weeks."]),
  "frame-drawings.zip": zip({ "read-me.txt": "The frame of the HB-300, in centimetres.\n", "hb-300-size-54.csv": "part,length\nseat tube,54\ntop tube,56\nhead tube,14\n", "hb-300-size-56.csv": "part,length\nseat tube,56\ntop tube,57\nhead tube,16\n" }),
  "sad-seal.wav": howl(),
};
for (const [name, bytes] of Object.entries(all)) { await Bun.write(path.join(import.meta.dir, name), bytes); console.log(name, bytes.length); }
console.log("all", Object.values(all).reduce((sum, { length }) => sum + length, 0));
