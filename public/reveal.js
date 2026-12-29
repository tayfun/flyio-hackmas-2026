// Shows new tiles in the middle of the screen, then flies each one to its place while the page scrolls there.
// The tile itself moves, never a copy, because a frame loads again when it's put elsewhere in the page.

const APPEAR_MS = 250;
const HOLD_MS = 1500;
const SHORT_HOLD_MS = 800; // when more are waiting
const FLY_MS = 750;
const MAX_ZOOM = 1.3;
const TOP_ROOM = 64; // for the agent's status, which stays at the top while it works

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const between = (from, to, part) => from + (to - from) * part;
const ease = (part) => (part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2);

/** Resolves when all are in place. A click or Escape puts them there at once. */
export async function reveal(elements) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    elements.at(-1).scrollIntoView({ block: "center" });
    return;
  }
  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";
  let isSkipped = false;
  const skip = (event) => {
    if (event.type === "click" || event.key === "Escape") isSkipped = true;
  };
  backdrop.addEventListener("click", skip);
  addEventListener("keydown", skip);
  document.body.append(backdrop);
  for (const { classList } of elements) {
    classList.remove("arriving"); // the simpler entrance
    classList.add("waiting");
  }

  for (const [index, element] of elements.entries()) {
    element.classList.replace("waiting", "revealing");
    const hold = index < elements.length - 1 ? SHORT_HOLD_MS : HOLD_MS;
    await show(element, backdrop, hold, () => isSkipped);
    element.classList.remove("revealing");
    for (const name of ["translate", "scale", "opacity"]) element.style[name] = "";
    element.animate({ outline: ["4px solid var(--accent)", "4px solid transparent"] }, { duration: 1400, easing: "ease-in" });
  }
  removeEventListener("keydown", skip);
  backdrop.remove();
}

/** Each frame works out the tile's place again, so it stays right if the page scrolls or changes meanwhile. */
function show(element, backdrop, hold, isSkipped) {
  const start = performance.now();
  let scrollStart;
  return new Promise((resolve) => {
    const step = (now) => {
      if (isSkipped() || !element.isConnected) return resolve();
      const time = Math.max(0, now - start);
      const appeared = clamp(time / APPEAR_MS, 0, 1);
      const flown = ease(clamp((time - APPEAR_MS - hold) / FLY_MS, 0, 1));

      const { offsetWidth: width, offsetHeight: height } = element;
      const grid = element.parentElement.getBoundingClientRect();
      const left = grid.left + element.offsetLeft;
      const pageTop = grid.top + scrollY + element.offsetTop;
      const lowest = document.documentElement.scrollHeight - innerHeight;
      const scrollEnd = clamp(pageTop - Math.max(TOP_ROOM, (innerHeight - height) / 2), 0, Math.max(0, lowest));

      if (flown > 0) {
        scrollStart ??= scrollY;
        scrollTo(0, between(scrollStart, scrollEnd, flown));
      }
      // Measured on the screen: from the middle to where the tile will be once the page has scrolled.
      const x = between((document.documentElement.clientWidth - width) / 2, left, flown);
      const y = between((innerHeight - height) / 2, pageTop - scrollEnd, flown);
      const zoom = Math.min(MAX_ZOOM, (innerWidth * 0.92) / width, (innerHeight * 0.88) / height);
      element.style.translate = `${x - left}px ${y - (pageTop - scrollY)}px`;
      element.style.scale = between(zoom * between(0.85, 1, ease(appeared)), 1, flown);
      element.style.opacity = appeared;
      backdrop.style.opacity = Math.min(appeared, 1 - flown);

      if (time >= APPEAR_MS + hold + FLY_MS) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
