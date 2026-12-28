// Dragging a tile by its title to move it. It takes the place of the tile it's dropped on.

import { onDrag } from "./drag.js";

const SCROLL_ZONE = 70; // pixels from the top or bottom of the window

/** Calls onMove with the id of the tile whose place it should take. */
export function makeMovable(element, onMove) {
  onDrag(element.querySelector("h2"), (down) => {
    // Places on the page, so they stay right while it scrolls.
    const boxes = [...element.parentElement.children].map((tile) => {
      const { left, right, top, bottom } = tile.getBoundingClientRect();
      return { tile, left, right, top: top + scrollY, bottom: bottom + scrollY };
    });
    const startY = down.pageY;
    let mouse = { x: down.clientX, y: down.clientY };
    let target = element;

    const update = () => {
      const pageY = mouse.y + scrollY;
      element.style.translate = `${mouse.x - down.clientX}px ${pageY - startY}px`;
      const nearest = closest(boxes, mouse.x, pageY).tile;
      if (nearest === target) return;
      target.classList.remove("target");
      target = nearest;
      target.classList.toggle("target", target !== element);
    };
    const scrolling = setInterval(() => {
      const past = Math.min(0, mouse.y - SCROLL_ZONE) || Math.max(0, mouse.y - innerHeight + SCROLL_ZONE);
      if (past) scrollBy(0, past / 5);
    }, 16);
    addEventListener("scroll", update);
    element.classList.add("moving");

    return {
      move: (event) => {
        mouse = { x: event.clientX, y: event.clientY };
        update();
      },
      end: (wasCancelled) => {
        clearInterval(scrolling);
        removeEventListener("scroll", update);
        element.classList.remove("moving");
        element.style.translate = "";
        target.classList.remove("target");
        if (!wasCancelled && target !== element) onMove(target.dataset.id);
      },
    };
  });
}

/** The box at a point, or else the nearest one, so gaps and empty places count too. */
export function closest(boxes, x, y) {
  const distance = ({ left, right, top, bottom }) =>
    Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
  return boxes.reduce((best, box) => (distance(box) < distance(best) ? box : best));
}

/** The tiles with one moved to where another is. */
export function withMoved(tiles, id, targetId) {
  const to = tiles.findIndex((tile) => tile.id === targetId);
  return tiles.filter((tile) => tile.id !== id).toSpliced(to, 0, tiles.find((tile) => tile.id === id));
}
