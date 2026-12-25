import { expect, test } from "bun:test";
import { crop } from "./picture";

test("a picture becomes the square in its middle, and is never made larger", () => {
  expect(crop(4000, 300)).toEqual({ x: 1850, y: 0, side: 300, size: 300 });
  expect(crop(3000, 4001)).toEqual({ x: 0, y: 500, side: 3000, size: 512 });
  expect(crop(1, 1)).toEqual({ x: 0, y: 0, side: 1, size: 1 });
});
