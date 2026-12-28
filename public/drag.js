/**
 * Follows the mouse from pressing a handle until it's let go. Touch is left alone, because there it means scrolling.
 * `start(event)` returns { move(event), end(wasCancelled) }.
 */
export function onDrag(handle, start) {
  handle.addEventListener("pointerdown", (down) => {
    if (down.button !== 0 || down.pointerType === "touch") return;
    down.preventDefault();
    const { move, end } = start(down);
    const listening = new AbortController();
    const finish = (wasCancelled) => {
      listening.abort();
      delete document.body.dataset.dragging;
      end(wasCancelled);
    };
    const on = (target, type, listener) => target.addEventListener(type, listener, { signal: listening.signal });
    on(handle, "pointermove", (event) => (event.buttons ? move(event) : finish(false))); // let go where the page couldn't see it
    on(handle, "pointerup", () => finish(false));
    on(handle, "pointercancel", () => finish(true));
    on(document, "keydown", ({ key }) => key === "Escape" && finish(true));
    document.body.dataset.dragging = ""; // stops tile frames from taking the mouse
    handle.setPointerCapture(down.pointerId);
  });
}
