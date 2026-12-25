/** Compiles moot, ahead of time, to one program with the web app inside. The flags are in docs/bun.md. */
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { buildWeb } from "./web";

const root = path.resolve(import.meta.dir, "..");

export type Build = { test?: boolean; ui?: boolean; out: string; target?: string };
export async function build({ test = false, ui = true, out, target }: Build) {
  const from = performance.now(), work = path.join(root, "dist", `.build-${process.pid}-${path.basename(out)}`);
  mkdirSync(work, { recursive: true });
  try {
    const list = path.join(work, "assets.ts");
    const assets = ui ? await buildWeb() : [];
    const lines = await Promise.all(assets.map(async ({ path: at, type, body }, i) => {
      const gzip = /\.(js|css)$/.test(at), file = path.join(work, `${i}.bin`);
      await Bun.write(file, gzip ? Bun.gzipSync(body as Uint8Array<ArrayBuffer>, { level: 9 }) : body);
      return { load: `import f${i} from "./${i}.bin" with { type: "file" };`, row: `  { path: ${JSON.stringify(at)}, type: ${JSON.stringify(type)}, gzip: ${gzip}, body: Bun.file(f${i}) },` };
    }));
    await Bun.write(list, `${lines.map((l) => l.load).join("\n")}\nexport const ASSETS = [\n${lines.map((l) => l.row).join("\n")}\n];\n`);
    const built = await Bun.build({
      entrypoints: [path.join(root, "src/main.ts")],
      compile: { outfile: path.resolve(root, out), ...(target ? { target: target as Bun.Build.CompileTarget } : {}) },
      bytecode: true, format: "esm", minify: true, sourcemap: "none", target: "bun",
      define: { MOOT_RELEASE: String(!test), "process.env.NODE_ENV": '"production"' },
      plugins: [{ name: "assets", setup: (b) => { b.onResolve({ filter: /^\.\/assets$/ }, () => ({ path: list })); } }],
    });
    if (!built.success) throw new AggregateError(built.logs, "moot does not build");
  } finally { rmSync(work, { recursive: true, force: true }); }
  const { size } = Bun.file(path.resolve(root, out));
  console.log(`${path.relative(root, path.resolve(root, out))}  ${(size / 1e6).toFixed(1)} MB  ${((performance.now() - from) / 1000).toFixed(1)} s`);
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { test: { type: "boolean" }, "no-ui": { type: "boolean" }, out: { type: "string" }, target: { type: "string" } } });
  const ui = !values["no-ui"], test = values.test ?? false;
  await build({ test: test || !ui, ui, out: values.out ?? (ui ? (test ? "dist/moot-test" : "dist/moot") : "dist/moot-no-ui"), ...(values.target ? { target: values.target } : {}) });
}
