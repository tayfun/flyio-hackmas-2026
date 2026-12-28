// The page: runs the tiles in sealed frames, shows what the agent is doing, and sends requests.

import { fillFrame, tryTile } from "./frames.js";
import { makeMovable, withMoved } from "./move.js";
import { makeResizable, setSize } from "./resize.js";

const BUSY_POLL_MS = 500;
const IDLE_POLL_MS = 60_000;
const NEXT_SIZE = { small: "wide", wide: "tall", tall: "small" };

const $ = (id) => document.getElementById(id);
const shownTiles = new Map(); // id -> { element, version, refresh }
let board;
let boardTimer;
let isChangingHome = false;

async function call(path, body) {
  const response = await fetch(path, body && {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

/** The time in the city shown, wherever the page is opened. */
const timeHere = (date) =>
  date.toLocaleTimeString("en-GB", { timeZone: board.home.timezone, hour: "2-digit", minute: "2-digit" });

// ---- The board: the tiles, and what the agent is doing ----

async function refreshBoard() {
  clearTimeout(boardTimer);
  try {
    board = await call("/api/board");
    applyLook(board.look);
    showScreen();
    if (!board.home) return;
    $("city").textContent = board.home.city;
    showAgent(board.agent);
    showTiles(board.tiles);
    $("undo").disabled = !board.canUndo || board.agent.busy;
    if (board.trial) void tryTile(board.trial, makeTile(board.trial), board.look.theme, call);
  } catch (error) {
    showMessage(`Can't reach the dashboard: ${error.message}`);
  }
  if (!document.hidden) boardTimer = setTimeout(refreshBoard, board?.agent?.busy ? BUSY_POLL_MS : IDLE_POLL_MS);
}

/** The address search until there is a home, and while it's being changed. Otherwise the dashboard. */
function showScreen() {
  const isSetup = isChangingHome || !board.home;
  $("setup").hidden = !isSetup;
  $("dashboard").hidden = isSetup;
  $("close-setup").hidden = !board.home;
}

function showAgent({ busy, status, reply }) {
  const canBuild = !busy && board.needsBuild;
  $("agent").hidden = !busy && !reply && !canBuild;
  $("agent").classList.toggle("busy", busy);
  $("agent-text").textContent = busy ? `${status}…` : reply;
  $("stop").hidden = !busy;
  $("build").hidden = !canBuild;
}

function showMessage(text) {
  $("agent").hidden = false;
  $("agent").classList.remove("busy");
  $("agent-text").textContent = text;
}

function showTiles(tiles) {
  const wanted = new Set(tiles.map(({ id }) => id));
  for (const [id, { element }] of shownTiles) {
    if (wanted.has(id)) continue;
    element.remove();
    shownTiles.delete(id);
  }

  tiles.forEach((tile, index) => {
    let shown = shownTiles.get(tile.id);
    if (shown?.version !== tile.version) {
      const element = makeTile(tile);
      element.classList.add("arriving");
      if (shown) shown.element.replaceWith(element);
      else $("tiles").append(element);
      shown = { element, version: tile.version, refresh: connectTile(element, tile) };
      shownTiles.set(tile.id, shown);
    }
    const { element } = shown;
    if (!element.classList.contains("resizing")) setSize(element, tile.size);
    element.querySelector("[data-action=pin]").textContent = tile.pinned ? "Unpin" : "Pin";
    // Ordering with CSS keeps the frames in place. Moving a frame would reload it.
    element.style.order = index + 1;
  });
}

function makeTile({ id, title, reason, size }) {
  const element = $("tile").content.firstElementChild.cloneNode(true);
  setSize(element, size);
  element.dataset.id = id;
  element.querySelector("h2").textContent = title;
  element.querySelector(".reason").textContent = reason;
  return element;
}

/** Starts a tile. Returns a function that loads fresh data into it. */
function connectTile(element, tile) {
  const source = element.querySelector(".source");
  source.href = tile.sourcePage;
  const refresh = fillFrame(element.querySelector(".body"), tile, board.look.theme, {
    onData: ({ fetchedAt, stale }) => {
      if (!tile.sourceName) return;
      const time = timeHere(new Date(fetchedAt));
      source.textContent = `${tile.sourceName}, ${stale ? `old data from ${time}` : `${tile.freshness} at ${time}`}`;
      source.title = `Check this at ${source.host}`;
    },
    onProblem: () => {
      source.textContent = "Not working right now";
    },
  });
  const timer = setInterval(() => {
    if (!element.isConnected) clearInterval(timer);
    else if (!document.hidden) refresh();
  }, Math.max(60, tile.refreshSeconds) * 1000);

  element.querySelector(".actions").addEventListener("click", ({ target }) => {
    const { action } = target.dataset;
    if (action) void change("/api/tile", { id: tile.id, action, size: NEXT_SIZE[element.dataset.size] });
  });
  makeResizable(element, async (size) => {
    await change("/api/tile", { id: tile.id, action: "resize", size });
    element.classList.remove("resizing");
    showTiles(board.tiles); // puts the old size back if it couldn't be saved
  });
  makeMovable(element, async (target) => {
    showTiles(withMoved(board.tiles, tile.id, target)); // at once, without waiting for the server
    await change("/api/tile", { id: tile.id, action: "move", target });
    showTiles(board.tiles); // puts it back if it couldn't be saved
  });
  return refresh;
}

async function change(path, body = {}) {
  try {
    await call(path, body);
    await refreshBoard();
  } catch (error) {
    showMessage(error.message);
  }
}

let shownLook;

function applyLook(look) {
  const key = JSON.stringify(look);
  if (key === shownLook) return;
  shownLook = key;
  const { dataset, style } = document.documentElement;
  dataset.pattern = look.pattern;
  dataset.panels = look.panels;
  for (const [name, value] of Object.entries(look.variables)) style.setProperty(name, value);
  // Frames get their colours when they load, so draw them again.
  clearTiles();
}

function clearTiles() {
  for (const { element } of shownTiles.values()) element.remove();
  shownTiles.clear();
}

// ---- What the user does ----

$("find").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("matches").replaceChildren();
  $("find-message").textContent = "Searching…";
  try {
    const homes = await call(`/api/addresses?${new URLSearchParams({ q: $("address").value })}`);
    $("find-message").textContent = homes.length ? "Which one is it?" : "No match. Try adding the city or postcode.";
    $("matches").replaceChildren(...homes.map((home) => {
      const button = document.createElement("button");
      button.textContent = home.label;
      button.addEventListener("click", () => void chooseHome(home));
      const item = document.createElement("li");
      item.append(button);
      return item;
    }));
  } catch (error) {
    $("find-message").textContent = error.message;
  }
});

async function chooseHome(home) {
  $("find-message").textContent = "Setting up your dashboard…";
  try {
    await call("/api/home", home);
    clearTiles();
    closeSetup();
    await refreshBoard();
  } catch (error) {
    $("find-message").textContent = error.message;
  }
}

$("ask").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("request").value.trim();
  if (!text) return;
  $("request").value = "";
  await change("/api/ask", { text });
});
$("undo").addEventListener("click", () => change("/api/undo"));
$("stop").addEventListener("click", () => change("/api/stop"));
$("build").addEventListener("click", () => change("/api/build"));
$("move").addEventListener("click", () => {
  isChangingHome = true;
  showScreen();
  $("address").focus();
});
$("close-setup").addEventListener("click", closeSetup);
document.addEventListener("keydown", ({ key }) => {
  if (key === "Escape" && isChangingHome) closeSetup();
});

function closeSetup() {
  isChangingHome = false;
  $("find").reset();
  $("matches").replaceChildren();
  $("find-message").textContent = "";
  showScreen();
  $("move").focus();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  void refreshBoard();
  for (const { refresh } of shownTiles.values()) void refresh();
});

await refreshBoard();
