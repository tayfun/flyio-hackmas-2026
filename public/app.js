// The page: shows the core tiles, runs the agent's tiles in sealed frames, and sends requests.

import { fillFrame, tryTile } from "./frames.js";

const BUSY_POLL_MS = 1_500;
const IDLE_POLL_MS = 60_000;
const NEXT_SIZE = { small: "wide", wide: "tall", tall: "small" };

const $ = (id) => document.getElementById(id);
const shownTiles = new Map(); // id -> { element, version }
let board;
let boardTimer;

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

function make(tag, { className = "", text = "" } = {}, ...children) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  element.append(...children);
  return element;
}

/** The time in the city shown, wherever the page is opened. */
const timeHere = (date = new Date()) =>
  date.toLocaleTimeString("en-GB", { timeZone: board.home.timezone, hour: "2-digit", minute: "2-digit" });

// ---- The board: agent tiles and what the agent is doing ----

async function refreshBoard() {
  clearTimeout(boardTimer);
  try {
    board = await call("/api/board");
    $("setup").hidden = Boolean(board.home);
    $("dashboard").hidden = !board.home;
    if (!board.home) return;
    $("city").textContent = board.home.city;
    showAgent(board.agent);
    showTiles(board.tiles);
    $("undo").disabled = !board.canUndo || board.agent.busy;
    if (board.trial) void tryTile(board.trial, makeTile(board.trial), document.documentElement.dataset.theme, call);
  } catch (error) {
    showMessage(`Can't reach the dashboard: ${error.message}`);
  }
  if (!document.hidden) boardTimer = setTimeout(refreshBoard, board?.agent?.busy ? BUSY_POLL_MS : IDLE_POLL_MS);
}

function showAgent({ busy, status, reply }) {
  const isEmpty = !busy && board.tiles.length === 0;
  $("agent").hidden = !busy && !reply && !isEmpty;
  $("agent").classList.toggle("busy", busy);
  $("agent-text").textContent = busy ? `${status}…` : reply;
  $("stop").hidden = !busy;
  $("build").hidden = !isEmpty;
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
      shown = { element, version: tile.version };
      shownTiles.set(tile.id, shown);
      connectTile(element, tile);
    }
    const { element } = shown;
    for (const size of Object.keys(NEXT_SIZE)) element.classList.toggle(size, size === tile.size);
    element.dataset.size = tile.size;
    element.querySelector("[data-action=pin]").textContent = tile.pinned ? "Unpin" : "Pin";
    // Ordering with CSS keeps the frames in place. Moving a frame would reload it.
    element.style.order = index + 1;
  });
}

function makeTile({ title, reason, size }) {
  const element = $("agent-tile").content.firstElementChild.cloneNode(true);
  element.classList.add(size);
  element.querySelector("h2").textContent = title;
  element.querySelector(".reason").textContent = reason;
  return element;
}

function connectTile(element, tile) {
  const source = element.querySelector(".source");
  const refresh = fillFrame(element.querySelector(".body"), tile, document.documentElement.dataset.theme, {
    onData: ({ fetchedAt, stale }) => {
      const time = timeHere(new Date(fetchedAt));
      source.textContent = `${tile.sourceName}, ${stale ? `old data from ${time}` : `${tile.freshness} at ${time}`}`;
      source.title = source.textContent;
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
}

async function change(path, body = {}) {
  try {
    await call(path, body);
    await refreshBoard();
  } catch (error) {
    showMessage(error.message);
  }
}

// ---- The city: our own tiles ----

async function refreshCity() {
  if (!board?.home) return;
  try {
    const { weather, air, departures, calendar } = await call("/api/city");
    setTheme(weather.isDay ? "day" : "night");
    showClock();
    showWeather(weather);
    fill("air", air, showAir);
    fill("departures", departures, showDepartures);
    fill("calendar", calendar, showCalendar);
  } catch (error) {
    showMessage(`City data is unavailable: ${error.message}`);
  }
}

function setTheme(theme) {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;
  root.dataset.theme = theme;
  // Frames get their colours when they load, so draw them again.
  for (const { element } of shownTiles.values()) element.remove();
  shownTiles.clear();
  showTiles(board.tiles);
}

function showClock() {
  if (!board?.home) return;
  $("clock").textContent = timeHere();
  $("date").textContent = new Date().toLocaleDateString("en-GB", {
    timeZone: board.home.timezone, weekday: "long", day: "numeric", month: "long",
  });
}

function showWeather({ temperature, feelsLike, summary, high, low, rainChance, snowDepthCm }) {
  const degrees = (value) => `${Math.round(value)}°`;
  const snow = snowDepthCm ? `, ${snowDepthCm} cm of snow` : "";
  $("weather").replaceChildren(
    make("div", { className: "temperature", text: degrees(temperature) }),
    make("p", { text: `${summary}, feels like ${degrees(feelsLike)}${snow}` }),
    make("p", { text: `${degrees(low)} to ${degrees(high)} today, ${rainChance}% chance of rain` }),
  );
}

/** Fills one core tile, or says why it can't. */
function fill(id, { data, error }, show) {
  const tile = $(id);
  const content = error ? [make("p", { className: "quiet-text", text: "Not available right now." })] : show(data);
  tile.querySelector(".body").replaceChildren(...content);
  tile.classList.toggle("tall", content.length > 1 && id !== "air");
  tile.querySelector("footer").textContent = data ? `Updated at ${timeHere()}` : "";
}

function showAir({ usAqi, pm25, level }) {
  const colours = { Good: "good", Moderate: "warning", "Unhealthy for some": "serious" };
  const dot = make("i");
  dot.style.setProperty("--level", `var(--${colours[level] ?? "critical"})`);
  return [
    make("div", { className: "big", text: usAqi }),
    make("p", { className: "level" }, dot, level),
    make("p", { className: "quiet-text", text: `US index. Fine particles ${pm25} µg/m³` }),
  ];
}

function showDepartures(stops) {
  if (!stops) return [make("p", { className: "quiet-text", text: "No live transport source for this city yet." })];
  if (!stops.length) return [make("p", { className: "quiet-text", text: "Nothing is due within 500 m right now." })];
  return stops.map(({ name, metres, departures }) =>
    make("div", { className: "stop" },
      make("h3", { text: `${name}, ${metres} m` }),
      ...departures.map(({ line, destination, minutes }) =>
        make("div", { className: "departure" },
          make("b", { text: line }),
          make("span", { text: destination }),
          make("span", { text: minutes < 1 ? "due" : `${minutes} min` }),
        ),
      ),
    ),
  );
}

function showCalendar(events) {
  if (!events) return [make("p", { className: "quiet-text", text: "Google Calendar isn't connected yet." })];
  if (!events.length) return [make("p", { className: "quiet-text", text: "Nothing planned today." })];
  return events.map(({ title, location, start, end, allDay }) =>
    make("div", { className: `event${!allDay && new Date(end) < new Date() ? " past" : ""}` },
      make("time", { text: allDay ? "All day" : timeHere(new Date(start)) }),
      make("div", {}, make("div", { text: title }), make("div", { className: "quiet-text", text: location })),
    ),
  );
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
      const button = make("button", { text: home.label });
      button.addEventListener("click", () => void chooseHome(home));
      return make("li", {}, button);
    }));
  } catch (error) {
    $("find-message").textContent = error.message;
  }
});

async function chooseHome(home) {
  $("find-message").textContent = "Setting up your dashboard…";
  try {
    await call("/api/home", home);
    for (const { element } of shownTiles.values()) element.remove();
    shownTiles.clear();
    await refreshBoard();
    await refreshCity();
    $("matches").replaceChildren();
    $("find-message").textContent = "";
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
  $("dashboard").hidden = true;
  $("setup").hidden = false;
  $("address").focus();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  void refreshBoard();
  void refreshCity();
});
setInterval(showClock, 1_000);
setInterval(() => document.hidden || refreshCity(), IDLE_POLL_MS);

await refreshBoard();
await refreshCity();
