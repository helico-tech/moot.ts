/** Writes `docs/openapi.json` from the operation table. `--check`: fails when the file is another one. */
import path from "node:path";
import { openapi } from "../src/api/openapi";

const file = path.resolve(import.meta.dir, "../docs/openapi.json"), made = `${JSON.stringify(openapi(), null, 2)}\n`;
if (!process.argv.includes("--check")) await Bun.write(file, made);
else if (await Bun.file(file).text().catch(() => "") !== made) {
  console.error("docs/openapi.json is not that of src/api/ops.ts. Run: bun run gen");
  process.exitCode = 1;
}
