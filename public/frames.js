// Sealed frames for the tiles: feeds them data and listens for how it went.

const TRIAL_TIMEOUT_MS = 10_000;
const OVERFLOW_TOLERANCE = 6;
const BROKEN_TEXT = /\b(undefined|NaN|\[object Object\]|Invalid Date)\b/;

/** Puts a tile's frame in `container`. Returns a function that loads fresh data into it. */
export function fillFrame(container, tile, theme, { onData, onProblem, onDrawn = () => {}, onSetDone = () => {} }) {
  const { id, version, sourcePage } = tile;
  let data;
  const frame = document.createElement("iframe");
  frame.sandbox = "allow-scripts";
  frame.title = id;
  frame.src = `/frame?${new URLSearchParams({ id, version, theme })}`;

  const refresh = async () => {
    try {
      const response = await fetch(`/api/tile-data?${new URLSearchParams({ id, version })}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      ({ data } = result);
      onData(result);
      frame.contentWindow?.postMessage({ dash: true, data, sourcePage }, "*");
    } catch (error) {
      onProblem(error.message);
    }
  };

  const sendPhoto = async (url) => {
    const response = await fetch(`/tile-image?${new URLSearchParams({ id, version, url })}`);
    if (!response.ok) return; // its place stays empty
    const reader = new FileReader();
    reader.onload = () => frame.contentWindow?.postMessage({ dash: true, photo: url, src: reader.result }, "*");
    reader.readAsDataURL(await response.blob());
  };

  const listen = ({ source, data: message }) => {
    if (!frame.isConnected) return removeEventListener("message", listen);
    if (source !== frame.contentWindow || !message?.dash) return;
    if (message.kind === "ready") void refresh();
    if (message.kind === "problem") onProblem(String(message.text));
    if (message.kind === "drawn") onDrawn(message);
    if (message.kind === "photo") void sendPhoto(String(message.url));
    if (message.kind === "set done" && tile.isList && document.activeElement === frame) onSetDone(String(message.id), Boolean(message.isDone));
    // Only the tile the person just clicked in has the focus.
    if (message.kind === "open" && document.activeElement === frame && mayOpen(message.url, tile, data)) {
      open(message.url, "_blank", "noopener,noreferrer");
    }
  };
  container.replaceChildren(frame);
  addEventListener("message", listen);
  return refresh;
}

/** A link could carry data out, so a private tile may only use addresses that were in its data. */
function mayOpen(url, { isPrivate, sourcePage }, data) {
  if (typeof url !== "string" || !URL.canParse(url) || new URL(url).protocol !== "https:") return false;
  return !isPrivate || url === sourcePage || JSON.stringify(data ?? null).includes(JSON.stringify(url));
}

let current;

/** Draws a new tile out of sight and tells the server whether it works. */
export async function tryTile(tile, element, theme, call) {
  if (tile.key === current) return;
  current = tile.key;
  const stage = document.getElementById("trial");
  await call("/api/trial/start", { key: tile.key });
  stage.replaceChildren(element);

  const report = await new Promise((resolve) => {
    setTimeout(resolve, TRIAL_TIMEOUT_MS, { problem: "The tile drew nothing. Did it call dash.onData?" });
    fillFrame(element.querySelector(".body"), tile, theme, {
      onData: () => {},
      onProblem: (problem) => resolve({ problem }),
      onDrawn: (drawn) => resolve({ problem: findProblem(drawn), text: drawn.text }),
    });
  });
  stage.replaceChildren();
  await call("/api/trial/report", { key: tile.key, ...report });
}

function findProblem({ text, content, visible }) {
  if (!text) return "The tile is blank";
  const broken = text.match(BROKEN_TEXT);
  if (broken) return `The tile shows a broken value, "${broken[0]}".`;
  const [width, height] = content;
  if (width > visible[0] + OVERFLOW_TOLERANCE || height > visible[1] + OVERFLOW_TOLERANCE) {
    return `The content is ${width}x${height} px but only ${visible.join("x")} is visible. Show less or make it smaller.`;
  }
  return undefined;
}
