// The web server: serves the page and connects it to the tiles and the agent.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { Agent } from "./agent.ts";
import { BUILT_IN_IDS } from "./built-in.ts";
import { findAddresses, getTimezone, type Home } from "./city.ts";
import { type Look, lookOf } from "./design.ts";
import { fillUrl, isPrivate, LIST_SOURCE, mentions, readFeed, readWeather } from "./feeds.ts";
import { FRAME_CSP, framedTile } from "./frame.ts";
import { FIRST_BUILD } from "./prompt.ts";
import { list } from "./list.ts";
import { hides, type Places, type Size, SIZES, TileStore } from "./tiles.ts";
import { fetchImage } from "./fetcher.ts";
import { findPicture } from "./pictures.ts";
import { canSpeak, speak } from "./speech.ts";
import { summariseDay } from "./summary.ts";
import { TrialRoom } from "./trial.ts";

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "127.0.0.1";
const WEATHER_WAIT_MS = 800;
const MAX_BODY_BYTES = 20_000;
const PAGE_CSP = "default-src 'self'; img-src 'self' data:; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'";
const FILE_TYPES: Record<string, string> = { ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png" };
const PAGE_FILES = ["alerts.js", "app.js", "drag.js", "frames.js", "grid.js", "icon.svg", "layout.js", "listen.js", "og.png", "reveal.js", "style.css", "voice.js"];

const store = new TileStore(process.env.DATA_DIR ?? "data");
const trials = new TrialRoom();
const agent = new Agent(store, trials);

class UserError extends Error {}

function requireHome(): Home {
  if (!store.home) throw new UserError("Choose an address first");
  return store.home;
}

/** True until the agent has added something. */
function needsBuild(): boolean {
  return store.placements.every(({ id }) => BUILT_IN_IDS.includes(id));
}

/** Only sets the colours, so it's not worth waiting for a slow weather service. The clock is close enough until it answers. */
async function isDay(home: Home): Promise<boolean> {
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: home.timezone, hour: "2-digit", hourCycle: "h23" }));
  const byClock = hour >= 7 && hour < 19;
  const byWeather = readWeather(home).then((weather) => weather.isDay, () => byClock);
  return Promise.race([byWeather, wait(WEATHER_WAIT_MS, byClock)]);
}

async function currentLook(): Promise<Look> {
  const { home } = store;
  return home ? lookOf(store.design, (await isDay(home)) ? "day" : "night") : lookOf(undefined, "day");
}

/** Everything the page shows, apart from the data in the tiles. */
async function getBoard() {
  const { home } = store;
  if (!home) return { home: null, look: await currentLook() };
  const describe = <T extends { id: string; version: number }>(shown: T) => {
    const { html, sourceUrl, sourcePage = sourceUrl, ...tile } = store.read(shown.id, shown.version);
    return { ...tile, ...shown, sourcePage: fillUrl(sourcePage, home), isPrivate: isPrivate(sourceUrl), isList: sourceUrl === LIST_SOURCE };
  };
  const trial = trials.current;
  return {
    home,
    homes: store.homes,
    name: store.name,
    look: await currentLook(),
    picture: store.design?.picture ?? home.city,
    tiles: store.placements.map(describe),
    places: store.places,
    items: list.items,
    needsBuild: needsBuild(),
    canUndo: store.canUndo,
    agent: agent.activity,
    canSpeak: await canSpeak(),
    trial: trial ? describe(trial) : null,
  };
}

async function startAgent(request: string, askedByUser: boolean): Promise<void> {
  const home = requireHome();
  if (askedByUser && (await agent.steer(request))) return;
  if (agent.activity.busy) throw new UserError("The agent is still busy. Try again in a moment");
  void agent.run({ home, request, askedByUser });
}

async function getTileData(id: string, version: number) {
  const home = requireHome();
  const { sourceUrl, refreshSeconds } = store.read(id, version);
  const { data, fetchedAt, stale } = await readFeed(sourceUrl, home, refreshSeconds);
  return { data, fetchedAt, stale };
}

type TileChange = { id: string; action: string; size?: Size; columns?: number; places?: Places };

function changeTile({ id, action, size, columns, places }: TileChange): void {
  const placement = store.placements.find((tile) => tile.id === id);
  if (!placement) throw new UserError("That tile is no longer there");
  store.checkpoint();
  if (action === "remove") {
    const { title } = store.read(id, placement.version);
    store.remove(id);
    store.setPreferences([...store.preferences, hides(title)]);
  } else if (action === "arrange" && size && SIZES.includes(size) && isCell(columns) && areCells(places)) {
    store.resize(id, size);
    store.arrange(columns, places);
    store.pin(id, true);
  } else if (action === "pin") {
    store.pin(id, !placement.pinned);
  } else {
    throw new UserError("Unknown change");
  }
}

const isCell = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0 && Number(value) < 1000;

function areCells(places: unknown): places is Places {
  return typeof places === "object" && places !== null && Object.values(places).every((place) => isCell(place?.x) && isCell(place?.y));
}

function openCity(home: Home): void {
  if (agent.activity.busy) throw new UserError("The agent is still busy. Stop it or wait before changing city");
  agent.dismiss(); // its answer was about the other city
  store.setHome(home);
  if (list.items.some(({ done }) => !done)) store.showList();
}

type Handler = (input: any) => unknown;

const getRoutes: Record<string, Handler> = {
  "/api/board": getBoard,
  "/api/runs": () => agent.runs,
  "/api/addresses": ({ q }) => findAddresses(String(q ?? "")),
  "/api/tile-data": ({ id, version }) => getTileData(id, Number(version)),
};

const postRoutes: Record<string, Handler> = {
  "/api/home": async ({ label, city, country, lat, lon }) => {
    if (![label, city, country].every((text) => typeof text === "string") || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      throw new UserError("That isn't an address");
    }
    const place = { label, city, country, lat, lon };
    const timezone = await getTimezone(place).catch(() => {
      throw new UserError("Couldn't look up the time there. Try again in a moment");
    });
    openCity({ ...place, timezone });
    if (needsBuild()) await startAgent(FIRST_BUILD, false);
  },
  "/api/city/open": ({ label }) => {
    const home = store.homes.find((one) => one.label === label);
    if (!home) throw new UserError("That city is no longer in your list");
    openCity(home);
  },
  "/api/city/remove": ({ label }) => {
    if (label === store.home?.label) {
      const next = store.homes.find((one) => one.label !== label);
      if (!next) throw new UserError("Add another city before removing this one");
      openCity(next);
    }
    store.forgetHome(String(label));
  },
  "/api/build": () => startAgent(FIRST_BUILD, false),
  "/api/ask": ({ text }) => {
    if (typeof text !== "string" || !text.trim()) throw new UserError("Say what you'd like to change");
    return startAgent(text.trim().slice(0, 1_000), true);
  },
  "/api/stop": () => agent.stop(),
  "/api/dismiss": () => agent.dismiss(),
  "/api/tile": changeTile,
  "/api/item": ({ id, action }) => {
    if (!list.items.some((item) => item.id === id)) throw new UserError("That's no longer on your list");
    if (action === "dismiss") list.dismiss(id);
    else if (action === "done" || action === "not done") list.setDone(id, action === "done");
    else throw new UserError("Unknown change");
  },
  "/api/summary": async () => {
    if (!(await canSpeak())) throw new UserError("Connect Deepgram to the Sprite to hear your day");
    return speak(await summariseDay(requireHome(), store.placements.map(({ id }) => id)));
  },
  "/api/undo": () => store.undo(),
  "/api/trial/start": ({ key }) => trials.start(key),
  "/api/trial/report": ({ key, problem, text }) => trials.report(key, { problem, text }),
};

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? "/", "http://localhost");
  const query = Object.fromEntries(url.searchParams);

  if (request.method === "POST" && Object.hasOwn(postRoutes, url.pathname)) {
    // Other sites can't send this type without permission, so they can't act as the user.
    if (request.headers["content-type"] !== "application/json") return sendJson(response, 415, { error: "Send JSON" });
    const result = await postRoutes[url.pathname]!(await readBody(request));
    if (Buffer.isBuffer(result)) return sendMedia(response, "audio/mpeg", result, "no-store");
    return sendJson(response, 200, result ?? {});
  }
  if (request.method !== "GET") return sendJson(response, 405, { error: "Not allowed" });
  if (Object.hasOwn(getRoutes, url.pathname)) return sendJson(response, 200, await getRoutes[url.pathname]!(query));
  if (url.pathname === "/frame") {
    const { html } = store.read(query.id ?? "", Number(query.version));
    return send(response, 200, "text/html", framedTile(html, lookOf(store.design, query.theme === "day" ? "day" : "night")), FRAME_CSP);
  }

  if (url.pathname === "/picture" || url.pathname === "/picture/credit") {
    const picture = await findPicture(query.article ?? "", query.use === "city" ? "city" : "tile");
    if (!picture) return sendJson(response, 404, { error: "There is no photo of that" });
    if (url.pathname === "/picture") return sendImage(response, picture.imageUrl);
    return void response.writeHead(302, { location: picture.creditPage, "referrer-policy": "no-referrer" }).end();
  }
  if (url.pathname === "/tile-image") {
    const { sourceUrl, refreshSeconds } = store.read(query.id ?? "", Number(query.version));
    const { data } = await readFeed(sourceUrl, requireHome(), refreshSeconds);
    if (isPrivate(sourceUrl) || !query.url || !mentions(data, query.url)) {
      return sendJson(response, 403, { error: "That photo isn't in the tile's data" });
    }
    return sendImage(response, query.url);
  }

  // The page and look.css carry the current look, so even the first thing drawn has the right colours, fonts and header.
  if (url.pathname === "/") {
    const { pattern, panels } = await currentLook();
    const header = /\bheader=folded\b/.test(request.headers.cookie ?? "") ? "folded" : "open";
    const page = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
    // Link previews need the image's full address, and only the request knows where we are.
    const host = /^[\w.-]+(:\d+)?$/.exec(request.headers.host ?? "")?.[0];
    return send(response, 200, "text/html", page
      .replace("data-loading", `data-loading data-pattern="${pattern}" data-panels="${panels}" data-header="${header}"`)
      .replace('content="/og.png"', host ? `content="https://${host}/og.png"` : "$&"), PAGE_CSP);
  }
  if (url.pathname === "/look.css") {
    const { variables } = await currentLook();
    return send(response, 200, "text/css", `:root { ${Object.entries(variables).map(([name, value]) => `${name}: ${value};`).join(" ")} }`, PAGE_CSP);
  }

  const file = url.pathname.slice(1);
  if (!PAGE_FILES.includes(file)) return sendJson(response, 404, { error: "Not found" });
  const content = await readFile(new URL(`../public/${file}`, import.meta.url));
  send(response, 200, FILE_TYPES[extname(file)]!, content, PAGE_CSP);
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new UserError("That is too long");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) ?? {};
  } catch {
    throw new UserError("That isn't valid JSON");
  }
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  send(response, status, "application/json", JSON.stringify(body), "default-src 'none'");
}

async function sendImage(response: ServerResponse, url: string): Promise<void> {
  const { contentType, body } = await fetchImage(url);
  sendMedia(response, contentType, body, "private, max-age=86400");
}

function sendMedia(response: ServerResponse, contentType: string, body: Buffer, caching: string): void {
  response.writeHead(200, {
    "content-type": contentType,
    "content-security-policy": "default-src 'none'",
    "x-content-type-options": "nosniff",
    "cache-control": caching,
  });
  response.end(body);
}

function send(response: ServerResponse, status: number, type: string, body: string | Buffer, csp: string): void {
  response.writeHead(status, {
    "content-type": `${type}; charset=utf-8`,
    "content-security-policy": csp,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
  });
  response.end(body);
}

createServer((request, response) => {
  handle(request, response).catch((error: Error) => {
    if (!(error instanceof UserError)) console.error(request.method, request.url, error);
    sendJson(response, error instanceof UserError ? 400 : 502, { error: error.message });
  });
}).listen(PORT, HOST, () => console.log(`Life Happens is on http://${HOST}:${PORT}`));
