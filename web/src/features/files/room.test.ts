import { expect, test } from "bun:test";
import { room } from "./room";

test("a picture has the room of its own shape, inside the box, and can always be pressed", () => {
  expect(room(1600, 1200)).toEqual({ width: 400, height: 300 });
  expect(room(1200, 1600)).toEqual({ width: 240, height: 320 });
  expect(room(200, 100)).toEqual({ width: 200, height: 100 });
  expect(room(4000, 300)).toEqual({ width: 400, height: 80 }); // cropped
  expect(room(16, 16)).toEqual({ width: 80, height: 80 });
  expect(room(null, null)).toEqual({ width: 400, height: 320 });
});
