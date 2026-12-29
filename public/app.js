// The page: runs the tiles in sealed frames, shows what the agent is doing, and sends requests.

import { connectAlerts } from "./alerts.js";
import { fillFrame, tryTile } from "./frames.js";
import { makeGrid } from "./grid.js";
import { connectListen } from "./listen.js";
import { reveal } from "./reveal.js";
import { connectVoice } from "./voice.js";

const BUSY_POLL_MS = 500;
const IDLE_POLL_MS = 60_000;
const RETRY_MS = 5_000;

const $ = (id) => document.getElementById(id);
const shownTiles = new Map(); // id -> { element, version, refresh }
let board;
let boardTimer;
let refreshes = 0;
let isChangingHome = false;
let isRevealing = false;
let isStatusClosed = false; // until the agent is done
let known = {}; // the home and tiles shown last, to notice new tiles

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

const grid = makeGrid(
  $("tiles"),
  (arrangement) => call("/api/tile", { action: "arrange", ...arrangement }),
  async (problem) => {
    await refreshBoard(); // puts everything back if it couldn't be saved
    if (problem) showMessage(problem);
  },
);

const changeItem = (id, action) => change("/api/item", { id, action });
const showAlerts = connectAlerts($("alert"), async (id, action) => {
  await call("/api/item", { id, action });
  await refreshBoard();
});
let shownItems;

/** Loads the list's tile again when something on it changed. */
function refreshList() {
  const key = JSON.stringify(board.items);
  if (key === shownItems) return;
  shownItems = key;
  for (const { id, isList } of board.tiles) if (isList) void shownTiles.get(id)?.refresh();
}

/** Goes by the person's own clock: they may be looking at a city where it's another time of day. */
function greeting(hour, name) {
  const who = name ? `, ${name}` : "";
  if (hour < 5) return `Still up${who}?`;
  if (hour < 12) return `Good morning${who}`;
  return `Good ${hour < 18 ? "afternoon" : "evening"}${who}`;
}

/** The time in the city shown, wherever the page is opened. */
const timeHere = (date) =>
  date.toLocaleTimeString("en-GB", { timeZone: board.home.timezone, hour: "2-digit", minute: "2-digit" });

// ---- The board: the tiles, and what the agent is doing ----

async function refreshBoard() {
  clearTimeout(boardTimer);
  try {
    const turn = ++refreshes;
    const latest = await call("/api/board");
    if (turn !== refreshes) return; // a newer answer is on its way
    board = latest;
    delete document.documentElement.dataset.loading;
    showScreen();
    if (!board.home) return applyLook(board.look);
    $("greeting").textContent = greeting(new Date().getHours(), board.name);
    $("city").textContent = board.home.city;
    showCities();
    showPicture($("hero"), board.picture, "city");
    showAgent(board.agent);
    if ($("history").open) void showHistory();
    if (!grid.isBusy && !isRevealing) {
      if (known.home !== board.home.label) clearTiles(); // the same tiles, but about another place
      applyLook(board.look);
      showTiles(board.tiles);
      grid.show(board.tiles, board.places);
      void revealNewTiles();
    }
    refreshList();
    showAlerts(board.items, (due) => timeHere(new Date(due)));
    $("listen").hidden = !board.canSpeak;
    $("undo").disabled = !board.canUndo || board.agent.busy;
    if (board.trial) void tryTile(board.trial, makeTile(board.trial), board.look.theme, call);
  } catch (error) {
    const problem = `Can't reach the dashboard: ${error.message}`;
    showMessage(problem);
    $("loading-text").textContent = `${problem}. Trying again…`;
  }
  const isLoading = "loading" in document.documentElement.dataset;
  if (!document.hidden) boardTimer = setTimeout(refreshBoard, isLoading ? RETRY_MS : board?.agent?.busy ? BUSY_POLL_MS : IDLE_POLL_MS);
}

/** Shows the skeleton until the board of the new city is here. `request` is what changes the city. */
async function loadCity(name, request) {
  clearTimeout(boardTimer);
  refreshes++; // an answer that's still on its way is about the old city
  $("skeleton-city").textContent = name;
  $("loading-text").textContent = `Loading ${name || "your dashboard"}…`;
  document.documentElement.dataset.loading = "";
  let problem;
  try {
    await request?.();
  } catch (error) {
    problem = error.message;
  }
  await refreshBoard();
  if (problem) showMessage(problem);
}

/** The address search until there is a home, and while it's being changed. Otherwise the dashboard. */
function showScreen() {
  const isSetup = isChangingHome || !board.home;
  $("setup").hidden = !isSetup;
  $("dashboard").hidden = isSetup;
  $("close-setup").hidden = !board.home;
  $("setup-title").textContent = board.home ? "Which city?" : "Where do you live?";
}

/** Tiles added while someone is watching. Not the ones that were there when the page opened or the city changed. */
async function revealNewTiles() {
  const ids = board.tiles.map(({ id }) => id);
  const added = known.home === board.home.label ? ids.filter((id) => !known.ids.includes(id)) : [];
  known = { home: board.home.label, ids };
  if (!added.length || $("dashboard").hidden) return;
  isRevealing = true;
  await reveal(added.map((id) => shownTiles.get(id).element));
  isRevealing = false;
  void refreshBoard(); // what changed in the meantime
}

function showCities() {
  const { home, homes, agent } = board;
  const button = (label, onClick, ...content) => {
    const element = document.createElement("button");
    element.append(...content);
    element.ariaLabel = label;
    element.disabled = agent.busy;
    element.addEventListener("click", onClick);
    return element;
  };
  const line = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  const item = (one) => {
    const isCurrent = one.label === home.label;
    const time = new Date().toLocaleTimeString("en-GB", { timeZone: one.timezone, hour: "2-digit", minute: "2-digit" });
    const open = button(`${one.city}, ${time}`, () => {
      $("cities").hidePopover();
      if (!isCurrent) void loadCity(one.city, () => call("/api/city/open", { label: one.label }));
    }, line("b", one.city), line("time", time), line("small", one.label));
    if (isCurrent) open.ariaCurrent = "true";
    const element = document.createElement("li");
    element.append(open);
    if (homes.length > 1) element.append(button(`Remove ${one.city}`, () => {
      const remove = () => call("/api/city/remove", { label: one.label });
      if (isCurrent) void loadCity(homes.find(({ label }) => label !== one.label).city, remove);
      else void change("/api/city/remove", { label: one.label });
    }, "✕"));
    return element;
  };
  // Only when something changed, so a button doesn't go away under the mouse.
  const key = JSON.stringify([home.label, homes, agent.busy, timeHere(new Date())]);
  if ($("cities").dataset.shown === key) return;
  $("cities").dataset.shown = key;
  $("city-list").replaceChildren(...homes.map(item));
  $("add-city").disabled = agent.busy;
  $("cities-busy").hidden = !agent.busy;
}

function showAgent({ busy, status, reply }) {
  const canBuild = !busy && board.needsBuild;
  if (!busy) isStatusClosed = false;
  $("agent").hidden = busy ? isStatusClosed : !reply && !canBuild;
  $("close-status").hidden = !busy && !reply;
  $("agent").classList.toggle("busy", busy);
  $("agent-text").textContent = busy ? `${status}…` : reply;
  $("stop").hidden = !busy;
  $("build").hidden = !canBuild;
}

function showMessage(text) {
  $("agent").hidden = false;
  $("agent").classList.remove("busy");
  $("close-status").hidden = false;
  $("agent-text").textContent = text;
}

/** What was asked, what the agent did for it and what it answered, newest first. */
async function showHistory() {
  const runs = await call("/api/runs");
  const line = (className, text) => {
    const element = document.createElement("p");
    element.className = className;
    element.textContent = text;
    return element;
  };
  $("runs").replaceChildren(...runs.reverse().map(({ at, request, steps, reply }) => {
    const item = document.createElement("li");
    const date = new Date(at);
    const day = date.toLocaleDateString("en-GB", { timeZone: board.home.timezone, weekday: "short", day: "numeric", month: "short" });
    item.append(line("when", `${day}, ${timeHere(date)}`), line("request", request), line("steps", steps.join(" · ")), line("reply", reply || "Working on it…"));
    return item;
  }));
  $("no-runs").hidden = runs.length > 0;
}

function showTiles(tiles) {
  const isFirstDraw = !shownTiles.size; // they take the place of the skeleton, so they don't fade in
  const wanted = new Set(tiles.map(({ id }) => id));
  for (const [id, { element }] of shownTiles) {
    if (wanted.has(id)) continue;
    element.remove();
    shownTiles.delete(id);
  }

  for (const tile of tiles) {
    let shown = shownTiles.get(tile.id);
    if (shown?.version !== tile.version) {
      const element = makeTile(tile);
      if (!isFirstDraw) element.classList.add("arriving");
      if (shown) shown.element.replaceWith(element);
      else $("tiles").append(element);
      shown = { element, version: tile.version, refresh: connectTile(element, tile) };
      shownTiles.set(tile.id, shown);
      grid.connect(element);
    }
    const { element } = shown;
    showPicture(element.querySelector(".top"), tile.picture, "tile");
    element.querySelector("[data-action=pin]").textContent = tile.pinned ? "Unpin" : "Pin";
  }
}

/** Puts the photo of a Wikipedia article behind an element, with a link to who took it. */
function showPicture(element, article, use) {
  const query = article && new URLSearchParams({ article, use });
  element.classList.toggle("photo", Boolean(article));
  element.style.setProperty("--photo", article ? `url("/picture?${query}")` : "none");
  if (article) element.querySelector(".credit").href = `/picture/credit?${query}`;
}

function makeTile({ id, title, reason, size }) {
  const element = $("tile").content.firstElementChild.cloneNode(true);
  element.dataset.size = size;
  element.dataset.id = id;
  element.querySelector("h2").textContent = title;
  element.querySelector(".reason").textContent = reason;
  return element;
}

/** Starts a tile. Returns a function that loads fresh data into it. */
function connectTile(element, tile) {
  const source = element.querySelector(".source");
  source.href = tile.sourcePage;
  source.hidden = !tile.sourceName;
  const body = element.querySelector(".body");
  body.classList.add("loading");
  const refresh = fillFrame(body, tile, board.look.theme, {
    onDrawn: () => body.classList.remove("loading"),
    onData: ({ fetchedAt, stale }) => {
      if (!tile.sourceName) return;
      const time = timeHere(new Date(fetchedAt));
      source.textContent = `${tile.sourceName}, ${stale ? `old data from ${time}` : `${tile.freshness} at ${time}`}`;
      source.title = `Check this at ${source.host}`;
    },
    onProblem: () => {
      body.classList.remove("loading");
      source.textContent = "Not working right now";
    },
    onSetDone: (id, isDone) => void changeItem(id, isDone ? "done" : "not done"),
  });
  const timer = setInterval(() => {
    if (!element.isConnected) clearInterval(timer);
    else if (!document.hidden) refresh();
  }, Math.max(60, tile.refreshSeconds) * 1000);

  element.querySelector(".actions").addEventListener("click", ({ target }) => {
    const { action } = target.dataset;
    if (action === "resize") grid.nextSize(tile.id);
    else if (action) void change("/api/tile", { id: tile.id, action });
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
    closeSetup();
    await loadCity(home.city);
    $("city").focus();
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
connectVoice($("speak"), $("request"), showMessage);
const stopListening = connectListen($("listen"), showMessage);
$("speak").addEventListener("click", stopListening); // or the microphone would hear it
$("undo").addEventListener("click", () => change("/api/undo"));
$("stop").addEventListener("click", () => change("/api/stop"));
$("close-status").addEventListener("click", () => {
  if (!board.agent.busy) return change("/api/dismiss");
  isStatusClosed = true;
  showAgent(board.agent);
});
for (const id of ["agent-text", "open-history"]) {
  $(id).addEventListener("click", async () => {
    isStatusClosed = false; // the way back to Stop
    showAgent(board.agent);
    $("history").showModal();
    await showHistory().catch((error) => showMessage(error.message));
  });
}
$("history").addEventListener("click", ({ target }) => {
  if (target === $("history")) $("history").close(); // outside the box
});
$("build").addEventListener("click", () => change("/api/build"));
$("cities").addEventListener("beforetoggle", () => {
  const { left, bottom } = $("city").getBoundingClientRect();
  $("cities").style.left = `${left + scrollX}px`;
  $("cities").style.top = `${bottom + scrollY + 8}px`;
});
$("fold").addEventListener("click", async () => {
  const { dataset } = document.documentElement;
  if ("folding" in dataset) return;
  dataset.folding = ""; // names the parts that move, see style.css
  if (document.startViewTransition) await document.startViewTransition(fold).finished;
  else fold();
  delete dataset.folding;
});
function fold() {
  const { dataset } = document.documentElement;
  dataset.header = dataset.header === "folded" ? "open" : "folded";
  // A cookie, so the server can send the page folded and it never opens up while loading.
  document.cookie = `header=${dataset.header}; path=/; max-age=31536000; samesite=strict`;
  showFold();
}
$("add-city").addEventListener("click", () => {
  $("cities").hidePopover();
  isChangingHome = true;
  showScreen();
  $("address").focus();
});
$("close-setup").addEventListener("click", closeSetup);
document.addEventListener("keydown", ({ key }) => {
  if (key === "Escape" && isChangingHome) closeSetup();
});

function showFold() {
  const isFolded = document.documentElement.dataset.header === "folded";
  $("fold").title = isFolded ? "Show the photo and city" : "Hide the photo and city";
  $("fold").ariaLabel = $("fold").title;
  $("fold").ariaExpanded = String(!isFolded);
}
showFold();

function closeSetup() {
  isChangingHome = false;
  $("find").reset();
  $("matches").replaceChildren();
  $("find-message").textContent = "";
  showScreen();
  $("city").focus();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  void refreshBoard();
  for (const { refresh } of shownTiles.values()) void refresh();
});

await refreshBoard();
