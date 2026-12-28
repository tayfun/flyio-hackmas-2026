// Draws the tiles on the grid, and lets a person drag them to move them and pull their edges to resize them.
// While dragging, the other tiles make way, so what you see is what you get when you let go.

import { onDrag } from "./drag.js";
import { bottomOf, layOut, moveBox, nextSize, resizeBox } from "./layout.js";

const GAP = 14;
const ROW = 300 + GAP; // --row and --gap in style.css
const MIN_COLUMN = 290;
const SCROLL_ZONE = 70; // pixels from the top or bottom of the window

/**
 * Calls `update` with where the mouse is on the page, which also changes when the page scrolls. It scrolls by
 * itself when the mouse is pulled to the top or bottom of the window.
 */
function followMouse(down, update) {
  let mouse = down;
  const follow = () => update({ pageX: mouse.clientX + scrollX, pageY: mouse.clientY + scrollY });
  const scrolling = setInterval(() => {
    const past = Math.min(0, mouse.clientY - SCROLL_ZONE) || Math.max(0, mouse.clientY - innerHeight + SCROLL_ZONE);
    // Not when a drag only starts there.
    if (past * (mouse.clientY - down.clientY) <= 0) return;
    scrollBy(0, past / 5);
    follow();
  }, 16);
  addEventListener("scroll", follow);
  return {
    move: (event) => {
      mouse = event;
      follow();
    },
    stop: () => {
      clearInterval(scrolling);
      removeEventListener("scroll", follow);
    },
  };
}

/**
 * `save({ id, columns, places, size })` stores what a person changed.
 * `onSaved(problem)` runs after it, when the board can be drawn again.
 */
export function makeGrid(container, save, onSaved) {
  const slot = document.createElement("div"); // shows where a moving tile will land
  slot.className = "slot";
  let tiles = [];
  let places = {}; // for each number of columns: id -> { x, y }
  let layout = { columns: 1, boxes: [] };
  let isBusy = false;

  const columnsNow = () => Math.max(1, Math.floor((container.clientWidth + GAP) / (MIN_COLUMN + GAP)));
  const boxOf = (id) => layout.boxes.find((box) => box.id === id);
  const elementOf = (id) => container.querySelector(`[data-id="${id}"]`);

  function draw(next, moving) {
    layout = next;
    container.style.setProperty("--columns", layout.columns);
    container.style.setProperty("--rows", bottomOf(layout.boxes));
    for (const box of layout.boxes) {
      const element = box.id === moving ? slot : elementOf(box.id);
      if (!element) continue; // the city is being changed
      element.dataset.size = box.size;
      for (const name of ["x", "y", "w", "h"]) element.style.setProperty(`--${name}`, box[name]);
    }
  }

  const redraw = () => {
    if (!isBusy) draw(layOut(tiles, columnsNow(), places[columnsNow()]));
  };
  new ResizeObserver(() => columnsNow() !== layout.columns && redraw()).observe(container);

  /** Saves the layout as it's drawn now, unless it's the same as before. */
  async function finish(id, before) {
    if (JSON.stringify(layout) !== JSON.stringify(before)) {
      const { columns, boxes } = layout;
      const places = Object.fromEntries(boxes.map(({ id, x, y }) => [id, { x, y }]));
      const problem = await save({ id, columns, places, size: boxOf(id).size }).then(() => "", (error) => error.message);
      isBusy = false;
      onSaved(problem);
    }
    isBusy = false;
  }

  /** How far the mouse has gone, in cells. */
  const cellsBetween = (from, to) => ({
    x: (to.pageX - from.pageX) / ((container.clientWidth + GAP) / layout.columns),
    y: (to.pageY - from.pageY) / ROW,
  });

  function startMoving(element, down) {
    if (isBusy) return;
    isBusy = true;
    const { id } = element.dataset;
    const before = layout;
    const from = boxOf(id);
    const mouse = followMouse(down, (to) => {
      element.style.translate = `${to.pageX - down.pageX}px ${to.pageY - down.pageY}px`;
      const moved = cellsBetween(down, to);
      draw(moveBox(before, id, { x: from.x + moved.x, y: from.y + moved.y }), id);
    });
    element.classList.add("moving");
    container.append(slot);
    draw(before, id);

    return {
      move: mouse.move,
      end: (wasCancelled) => {
        mouse.stop();
        slot.remove();
        const dropped = element.getBoundingClientRect();
        element.style.translate = "";
        draw(wasCancelled ? before : layout);
        const landed = element.getBoundingClientRect();
        element.classList.remove("moving");
        const offset = `${dropped.left - landed.left}px ${dropped.top - landed.top}px`;
        element.animate({ translate: [offset, "0px 0px"] }, { duration: 160, easing: "ease-out" });
        void finish(id, before);
      },
    };
  }

  function startResizing(element, edges, down) {
    if (isBusy) return;
    isBusy = true;
    const { id } = element.dataset;
    const before = layout;
    const mouse = followMouse(down, (to) => draw(resizeBox(before, id, edges, cellsBetween(down, to))));
    element.classList.add("resizing");
    return {
      move: mouse.move,
      end: (wasCancelled) => {
        mouse.stop();
        element.classList.remove("resizing");
        if (wasCancelled) draw(before);
        void finish(id, before);
      },
    };
  }

  return {
    /** True while someone is changing the layout. The tiles must stay as they are until it's saved. */
    get isBusy() {
      return isBusy;
    },
    show(newTiles, newPlaces) {
      tiles = newTiles;
      places = newPlaces;
      redraw();
    },
    /** Lets a tile be dragged, by anything but its links, its buttons and its content. */
    connect(element) {
      onDrag(element, (down) => {
        if (down.target.closest("a, button")) return;
        const edge = down.target.closest("[data-edge]");
        return edge ? startResizing(element, edge.dataset.edge, down) : startMoving(element, down);
      });
    },
    nextSize(id) {
      if (isBusy) return;
      isBusy = true;
      const before = layout;
      draw(nextSize(before, id));
      void finish(id, before);
    },
  };
}
