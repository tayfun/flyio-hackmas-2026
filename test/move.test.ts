import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error: a plain browser module, without types
import { closest, withMoved } from "../public/move.js";

test("a moved tile takes the place of the one it's dropped on", () => {
  const tiles = ["a", "b", "c", "d"].map((id) => ({ id }));
  const moved = (id: string, target: string) => withMoved(tiles, id, target).map((tile: { id: string }) => tile.id).join("");
  assert.equal(moved("a", "c"), "bcad");
  assert.equal(moved("d", "a"), "dabc");
  assert.equal(moved("b", "d"), "acdb");
});

test("dropping in a gap or an empty place counts for the nearest tile", () => {
  const one = { left: 0, right: 100, top: 0, bottom: 100 };
  const two = { left: 114, right: 214, top: 0, bottom: 100 };
  assert.equal(closest([one, two], 50, 50), one);
  assert.equal(closest([one, two], 112, 50), two);
  assert.equal(closest([one, two], 200, 900), two);
});
