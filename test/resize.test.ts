import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error: a plain browser module, without types
import { sizeAfter } from "../public/resize.js";

const small = { width: 300, height: 262 };
const wide = { width: 614, height: 262 };
const tall = { width: 300, height: 538 };

test("dragging an edge snaps to the nearest size", () => {
  const after = (from: string, edge: string, x: number, y: number, box: object) => sizeAfter(from, edge, { x, y }, box, 14);
  assert.equal(after("small", "right", 100, 0, small), "small");
  assert.equal(after("small", "right", 200, 0, small), "wide");
  assert.equal(after("small", "left", -200, 0, small), "wide");
  assert.equal(after("small", "left", 200, 0, small), "small");
  assert.equal(after("small", "bottom", 0, 5000, small), "tall");
  assert.equal(after("small", "top", 0, -200, small), "tall");
  assert.equal(after("wide", "right", -200, 0, wide), "small");
  assert.equal(after("tall", "bottom", 0, -200, tall), "small");
  assert.equal(after("wide", "right", 0, 300, wide), "wide");
  assert.equal(after("tall", "right", 200, 0, tall), "wide");
  assert.equal(after("tall", "right", 50, 0, tall), "tall");
});
