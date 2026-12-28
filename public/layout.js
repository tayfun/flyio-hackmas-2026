// Where each tile goes on the grid. No page code in here, only positions.
//
// A layout is { columns, boxes: [{ id, size, x, y, w, h }] }, counted in cells. Tiles never overlap, and
// they move up when there's room above. The tile a person is moving or resizing gets its place first.

export const SIZES = {
  small: { w: 1, h: 1 },
  wide: { w: 2, h: 1 },
  tall: { w: 1, h: 2 },
  large: { w: 2, h: 2 },
};

/** Tiles with a saved place get it. The others fill the first free spots, in order. */
export function layOut(tiles, columns, places = {}) {
  const boxes = tiles.map(({ id, size }) => {
    const { w, h } = SIZES[size];
    const box = { id, size, w: Math.min(w, columns), h };
    const place = places[id];
    return place ? { ...box, x: Math.min(place.x, columns - box.w), y: place.y } : box;
  });
  const placed = settle(boxes.filter((box) => box.y !== undefined).sort(inReadingOrder));
  for (const box of boxes) {
    if (box.y === undefined) placed.push({ ...box, ...firstSpot(box, placed, columns) });
  }
  return { columns, boxes: placed };
}

/** Moves a tile as close as possible to a point, which may be between cells. */
export function moveBox({ columns, boxes }, id, point) {
  const box = find(boxes, id);
  const x = clamp(Math.round(point.x), 0, columns - box.w);
  const rest = boxes.filter((other) => other !== box);
  let best;
  // Tiles move up into free space, so not every row is possible. Try them all and keep the closest.
  for (let y = 0; y <= bottomOf(boxes); y++) {
    const settled = settle([{ ...box, x, y }, ...rest.toSorted(inReadingOrder)]);
    const landed = find(settled, id);
    const cost = [
      Math.abs(landed.y - point.y),
      landed.x === box.x && landed.y === box.y ? 1 : 0,
      settled.filter((other) => !isSamePlace(other, find(boxes, other.id))).length,
    ];
    if (!best || isLess(cost, best.cost)) best = { cost, boxes: settled };
  }
  return { columns, boxes: best.boxes };
}

/** Pulls one or two edges ("right", "bottom right") by a number of cells. Other edges stay where they are. */
export function resizeBox({ columns, boxes }, id, edges, pulled) {
  const box = find(boxes, id);
  let { x, y, w, h } = box;
  if (edges.includes("right")) w = clamp(w + snap(pulled.x), 1, Math.min(2, columns - x));
  if (edges.includes("bottom")) h = clamp(h + snap(pulled.y), 1, 2);
  if (edges.includes("left")) {
    w = clamp(w - snap(pulled.x), 1, Math.min(2, x + w));
    x += box.w - w;
  }
  if (edges.includes("top")) {
    h = clamp(h - snap(pulled.y), 1, Math.min(2, y + h));
    y += box.h - h;
  }
  return withSize({ columns, boxes }, { ...box, x, y, w, h });
}

const NEXT_SIZE = { small: "wide", wide: "large", large: "tall", tall: "small" };

/** The next size, for the Resize button. With a single column only the height can change. */
export function nextSize(layout, id) {
  const box = find(layout.boxes, id);
  if (layout.columns === 1) return withSize(layout, { ...box, h: box.h === 1 ? 2 : 1 });
  const { w, h } = SIZES[NEXT_SIZE[box.size]];
  return withSize(layout, { ...box, x: Math.min(box.x, layout.columns - w), w, h });
}

function withSize({ columns, boxes }, box) {
  // A single column shows wide tiles narrow. They stay wide for bigger screens.
  const w = columns === 1 ? SIZES[box.size].w : box.w;
  const size = Object.keys(SIZES).find((name) => SIZES[name].w === w && SIZES[name].h === box.h);
  const rest = boxes.filter(({ id }) => id !== box.id).toSorted(inReadingOrder);
  return { columns, boxes: settle([{ ...box, size }, ...rest]) };
}

/**
 * Moves every box up until it rests on the one above it. In the first round the first box keeps its place,
 * and the others may pass it. Apart from that, boxes stay in order.
 */
function settle(boxes) {
  if (!boxes.length) return [];
  const [first, ...rest] = boxes;
  const placed = [];
  for (const box of rest) {
    let y = restingPlace(box, placed);
    if (overlaps({ ...box, y }, first)) y = first.y + first.h;
    placed.push({ ...box, y });
  }
  let current = [first, ...placed];
  for (;;) {
    const next = [];
    for (const box of current.toSorted(inReadingOrder)) next.push({ ...box, y: restingPlace(box, next) });
    if (next.every((box) => box.y === find(current, box.id).y)) return next;
    current = next;
  }
}

/** Just below everything placed so far that shares a column. */
const restingPlace = (box, placed) => bottomOf(placed.filter((other) => box.x < other.x + other.w && other.x < box.x + box.w));

function firstSpot(box, placed, columns) {
  for (let y = 0; ; y++) {
    for (let x = 0; x <= columns - box.w; x++) {
      if (!placed.some((other) => overlaps({ ...box, x, y }, other))) return { x, y };
    }
  }
}

/** Whole cells pulled. A third of a cell is enough to reach the next one. */
const snap = (cells) => Math.sign(cells) * Math.floor(Math.abs(cells) + 0.67);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const find = (boxes, id) => boxes.find((box) => box.id === id);
const isSamePlace = (a, b) => a.x === b.x && a.y === b.y;
const inReadingOrder = (a, b) => a.y - b.y || a.x - b.x;
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const bottomOf = (boxes) => Math.max(0, ...boxes.map(({ y, h }) => y + h));

function isLess(one, other) {
  const at = one.findIndex((value, index) => value !== other[index]);
  return at >= 0 && one[at] < other[at];
}
