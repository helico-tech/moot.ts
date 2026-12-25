/** Builds the web app with Bun's own bundler: every file, ready to be put in the binary. */
import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
export type Asset = { path: string; type: string; body: Uint8Array };

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", svg: "image/svg+xml", png: "image/png",
  woff2: "font/woff2", webmanifest: "application/manifest+json", json: "application/json",
};
export const typeOf = (file: string) => TYPES[file.split(".").at(-1)!] ?? "application/octet-stream";

/** Tailwind, for the one style sheet that asks for it. */
const tailwind: Bun.BunPlugin = {
  name: "tailwind",
  setup: (build) => {
    build.onLoad({ filter: /[\\/]styles[\\/]index\.css$/ }, async ({ path: file }) => {
      const base = path.dirname(file);
      const made = await compile(await Bun.file(file).text(), { base, from: file, shouldRewriteUrls: true, onDependency: () => {} });
      const sources = [...(made.root && made.root !== "none" ? [{ ...made.root, negated: false }] : []), ...made.sources];
      return { contents: made.build(new Scanner({ sources }).scan()), loader: "css" };
    });
  },
};

/** Bun writes a font into the style sheet. As a file of its own the browser fetches only the alphabets it needs. */
function fontsOut(css: string, assets: Asset[]) {
  return css.replace(/url\("?data:font\/woff2;base64,([A-Za-z0-9+/=]+)"?\)/g, (_, base64: string) => {
    const body = Buffer.from(base64, "base64"), name = `/assets/font-${Bun.hash(body).toString(36)}.woff2`;
    if (!assets.some((a) => a.path === name)) assets.push({ path: name, type: TYPES.woff2!, body });
    return `url(${name})`;
  });
}

export async function buildWeb({ minify = true } = {}): Promise<Asset[]> {
  const built = await Bun.build({
    entrypoints: [path.join(root, "web/src/main.tsx")],
    target: "browser", format: "esm", splitting: true, minify, plugins: [tailwind], publicPath: "/assets/", conditions: ["production"],
    define: { "process.env.NODE_ENV": JSON.stringify(minify ? "production" : "development") },
    naming: { entry: "[name]-[hash].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" },
  });
  if (!built.success) throw new AggregateError(built.logs, "the web app does not build");
  const assets: Asset[] = [];
  for (const out of built.outputs) {
    const name = path.basename(out.path);
    const body = name.endsWith(".css") ? new TextEncoder().encode(fontsOut(await out.text(), assets)) : new Uint8Array(await out.arrayBuffer());
    assets.push({ path: `/assets/${name}`, type: typeOf(name), body });
  }
  const one = (test: RegExp) => {
    const found = assets.filter((a) => test.test(a.path));
    if (found.length !== 1) throw new Error(`${test}: ${found.map((a) => a.path).join(" ") || "nothing"}`);
    return found[0]!.path;
  };
  const entry = `/assets/${path.basename(built.outputs.find((o) => o.kind === "entry-point")!.path)}`;
  const html = (await Bun.file(path.join(root, "web/index.html")).text())
    .replace("%SCRIPT%", entry).replace("%STYLE%", one(/^\/assets\/main-.*\.css$/)).replace("%FONT%", `/assets/font-${Bun.hash(await Bun.file(Bun.resolveSync("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", root)).bytes()).toString(36)}.woff2`);
  assets.push({ path: "/index.html", type: TYPES.html!, body: new TextEncoder().encode(html) });
  for (const file of new Bun.Glob("**/*").scanSync(path.join(root, "web/public"))) {
    assets.push({ path: `/${file}`, type: typeOf(file), body: await Bun.file(path.join(root, "web/public", file)).bytes() });
  }
  return assets;
}
