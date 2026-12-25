/** Runs while the web app is built (`with { type: "macro" }`): the page gets what `cn` knows of our classes, and not the 13 KB that work it out. */
import { compileToTables, mergeConfigs } from "cn/compiler";
import { defaultConfig } from "cn/config";

/** It must know our text sizes: to it, an unknown text-<name> is a colour, and cn("text-title", "text-muted-foreground") would drop the size. */
const OURS = { extend: { classGroups: { "font-size": [{ text: ["tag", "code", "title", "hero"] }] } } };

/** Each number as the step from the one before it, which packs to two thirds. `utils.ts` adds them up again. */
const steps = (_: string, value: unknown) => (value instanceof Int32Array ? [...value].map((n, i) => n - (value[i - 1] ?? 0)) : value);
export const cnTables = () => JSON.stringify(compileToTables(mergeConfigs(defaultConfig(), OURS)).tables, steps);
