/** Builds the web app with Bun's own bundler: every file, ready to be put in the binary. */
import { compile, optimize } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
export type Asset = { path: string; type: string; body: Uint8Array };

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", svg: "image/svg+xml", png: "image/png",
  woff2: "font/woff2", webmanifest: "application/manifest+json", json: "application/json",
};
export const typeOf = (file: string) => TYPES[file.split(".").at(-1)!] ?? "application/octet-stream";

/** Tailwind and its own optimiser, in the place of Bun's: that one loses a second `@supports` in a rule, and with it some of our colours. */
async function styles(assets: Asset[]) {
  const file = path.join(root, "web/src/styles/index.css"), base = path.dirname(file);
  const made = await compile(await Bun.file(file).text(), { base, from: file, shouldRewriteUrls: true, onDependency: () => {} });
  const sources = [...(made.root && made.root !== "none" ? [{ ...made.root, negated: false }] : []), ...made.sources];
  let css = optimize(made.build(new Scanner({ sources }).scan()), { file, minify: true }).code;
  for (const [all, font] of new Set(css.matchAll(/url\(([^)]+\.woff2)\)/g))) {
    const body = await Bun.file(path.resolve(base, font!)).bytes(), at = `/assets/${path.basename(font!, ".woff2")}-${hash(body)}.woff2`;
    if (!assets.some((one) => one.path === at)) assets.push({ path: at, type: TYPES.woff2!, body });
    css = css.replaceAll(all, `url(${at})`);
  }
  const body = new TextEncoder().encode(css), at = `/assets/index-${hash(body)}.css`;
  assets.push({ path: at, type: TYPES.css!, body });
  return at;
}
const hash = (body: Uint8Array) => Bun.hash(body).toString(36);
/** The page links the style sheet itself. */
const noCss: Bun.BunPlugin = { name: "no-css", setup: (build) => { build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" })); } };

export async function buildWeb({ minify = true } = {}): Promise<Asset[]> {
  const built = await Bun.build({
    entrypoints: [path.join(root, "web/src/main.tsx")],
    target: "browser", format: "esm", splitting: true, minify, plugins: [noCss], publicPath: "/assets/", conditions: ["production"],
    define: { "process.env.NODE_ENV": JSON.stringify(minify ? "production" : "development") },
    naming: { entry: "[name]-[hash].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" },
  });
  if (!built.success) throw new AggregateError(built.logs, "the web app does not build");
  const assets: Asset[] = [];
  for (const out of built.outputs) assets.push({ path: `/assets/${path.basename(out.path)}`, type: typeOf(out.path), body: new Uint8Array(await out.arrayBuffer()) });
  const style = await styles(assets), font = assets.find((one) => one.path.includes("inter-latin-wght-normal"))!.path;
  const entry = `/assets/${path.basename(built.outputs.find((o) => o.kind === "entry-point")!.path)}`;
  const html = (await Bun.file(path.join(root, "web/index.html")).text())
    .replace("%SCRIPT%", entry).replace("%STYLE%", style).replace("%FONT%", font);
  assets.push({ path: "/index.html", type: TYPES.html!, body: new TextEncoder().encode(html) });
  for (const file of new Bun.Glob("**/*").scanSync(path.join(root, "web/public"))) {
    assets.push({ path: `/${file}`, type: typeOf(file), body: await Bun.file(path.join(root, "web/public", file)).bytes() });
  }
  return assets;
}
