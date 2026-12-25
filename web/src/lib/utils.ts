import { type ClassValue, createCn } from "cn/engine";
import { cnTables } from "./cn-tables" with { type: "macro" };

const sums = (_: string, value: unknown) => {
  let sum = 0;
  return Array.isArray(value) && typeof value[0] === "number" ? Int32Array.from(value, (step: number) => (sum += step)) : value;
};
const merge = createCn(JSON.parse(cnTables(), sums));

/** Joins class names; of two that clash the last wins. */
export const cn = (...classes: ClassValue[]) => merge(...classes);
