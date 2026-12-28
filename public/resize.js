// Dragging a tile's edge to resize it. The tile snaps between the sizes that exist, so it's never in between.

export const SIZES = { small: { columns: 1, rows: 1 }, wide: { columns: 2, rows: 1 }, tall: { columns: 1, rows: 2 } };

export function setSize(element, size) {
  for (const name of Object.keys(SIZES)) element.classList.toggle(name, name === size);
  element.dataset.size = size;
}

/** Lets the edges of a tile be dragged. Calls onResize with the new size when it's let go. */
export function makeResizable(element, onResize) {
  for (const handle of element.querySelectorAll("[data-edge]")) {
    handle.addEventListener("pointerdown", (start) => {
      if (start.button !== 0) return;
      start.preventDefault();
      const from = element.dataset.size;
      const box = element.getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(element.parentElement).columnGap);
      const move = (event) => {
        if (!event.buttons) return end(event); // let go where the page couldn't see it
        const pulled = { x: event.clientX - start.clientX, y: event.clientY - start.clientY };
        setSize(element, sizeAfter(from, handle.dataset.edge, pulled, box, gap));
      };
      const end = (event) => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        if (event.type === "pointercancel") setSize(element, from);
        if (element.dataset.size === from) element.classList.remove("resizing");
        else onResize(element.dataset.size);
      };
      element.classList.add("resizing");
      handle.setPointerCapture(start.pointerId);
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    });
  }
}

/** The size closest to where the edge has been pulled. */
export function sizeAfter(from, edge, pulled, box, gap) {
  const sideways = edge === "left" || edge === "right";
  const outward = (sideways ? pulled.x : pulled.y) * (edge === "left" || edge === "top" ? -1 : 1);
  const length = sideways ? box.width : box.height;
  const cells = sideways ? SIZES[from].columns : SIZES[from].rows;
  const cell = (length - gap * (cells - 1)) / cells;
  const isDouble = length + outward > cell * 1.5 + gap / 2;
  const double = sideways ? "wide" : "tall";
  if (isDouble) return double;
  return from === double ? "small" : from;
}
