import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error: a plain browser module, without types
import { layOut, moveBox, nextSize, resizeBox, SIZES } from "../public/layout.js";

type Box = { id: string; size: string; x: number; y: number; w: number; h: number };
type Layout = { columns: number; boxes: Box[] };

/** A picture of the layout: one letter per cell. */
function draw({ columns, boxes }: Layout): string {
  const rows = Math.max(...boxes.map(({ y, h }) => y + h));
  const cells = Array.from({ length: rows }, () => Array(columns).fill("."));
  for (const { id, x, y, w, h } of boxes) {
    for (let row = y; row < y + h; row++) {
      for (let column = x; column < x + w; column++) {
        assert.equal(cells[row]![column], ".", `${id} overlaps`);
        cells[row]![column] = id;
      }
    }
  }
  return cells.map((row) => row.join("")).join(" ");
}

const board = (columns: number, sizes: Record<string, string>): Layout =>
  layOut(Object.entries(sizes).map(([id, size]) => ({ id, size })), columns);
const box = (layout: Layout, id: string) => layout.boxes.find((one) => one.id === id)!;

test("a tall tile can be dragged below a row of equal tiles", () => {
  const start = board(3, { T: "tall", b: "small", c: "small", d: "small", e: "small", f: "small", g: "small", h: "small" });
  assert.equal(draw(start), "Tbc Tde fgh");
  assert.equal(draw(moveBox(start, "T", { x: 0, y: 0.7 })), "fbc Tde Tgh");
  assert.equal(draw(moveBox(start, "T", { x: 1, y: 1 })), "fbc .Te .Th .d. .g.");
  assert.equal(draw(moveBox(start, "T", { x: 0, y: 0.2 })), draw(start));
});

test("a small tile changes places with a taller one below it", () => {
  const start = board(1, { s: "small", T: "tall", u: "small" });
  assert.equal(draw(moveBox(start, "s", { x: 0, y: 1.1 })), "T T s u");
});

test("pulling an edge changes only that side", () => {
  const start = board(3, { T: "tall", b: "small", c: "small", d: "small", e: "small" });
  assert.equal(draw(start), "Tbc Tde");
  assert.equal(draw(resizeBox(start, "T", "right", { x: 0.5, y: 9 })), "TTc TTe .b. .d.");
  assert.equal(draw(resizeBox(start, "c", "left", { x: -0.5, y: 0 })), "Tcc Tbe .d.");
  assert.equal(draw(resizeBox(start, "T", "bottom", { x: 9, y: -0.5 })), "Tbc .de");
  assert.equal(draw(resizeBox(start, "b", "bottom right", { x: 1, y: 1 })), "Tbb Tbb .dc ..e");
  assert.equal(draw(resizeBox(start, "T", "right", { x: 0.2, y: 0 })), draw(start));
});

test("one column changes only the height, and wide tiles stay wide elsewhere", () => {
  const taller = nextSize(board(1, { w: "wide", s: "small" }), "w");
  assert.equal(draw(taller), "w w s");
  assert.equal(box(taller, "w").size, "large");
});

test("whatever is dragged where, nothing overlaps, and only what was asked for changes", () => {
  let seed = 1;
  const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
  const names = Object.keys(SIZES);
  for (let round = 0; round < 1500; round++) {
    const columns = 1 + random(5);
    const tiles = [..."abcdefghi"].slice(0, 2 + random(8)).map((id) => ({ id, size: names[random(4)]! }));
    let layout: Layout = layOut(tiles, columns);
    for (let step = 0; step < 4; step++) {
      const before = box(layout, tiles[random(tiles.length)]!.id);
      if (random(2)) {
        const x = random(columns);
        layout = moveBox(layout, before.id, { x, y: random(80) / 10 });
        const after = box(layout, before.id);
        assert.equal(after.x, Math.min(x, columns - before.w));
        assert.deepEqual([after.w, after.h], [before.w, before.h]);
      } else {
        const edge = ["left", "right", "top", "bottom"][random(4)]!;
        layout = resizeBox(layout, before.id, edge, { x: random(30) / 10 - 1.5, y: random(30) / 10 - 1.5 });
        const after = box(layout, before.id);
        if (edge === "left" || edge === "right") assert.equal(after.h, before.h);
        else assert.deepEqual([after.w, after.x], [before.w, before.x]);
        if (edge === "right") assert.equal(after.x, before.x);
        if (edge === "left") assert.equal(after.x + after.w, before.x + before.w);
      }
      draw(layout);
      assert.equal(layout.boxes.length, tiles.length);
      // Opening the page again shows the same thing.
      const places = Object.fromEntries(layout.boxes.map(({ id, x, y }) => [id, { x, y }]));
      assert.equal(draw(layOut(layout.boxes, columns, places)), draw(layout));
    }
  }
});
