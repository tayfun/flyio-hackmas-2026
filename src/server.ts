// The web server: serves the page and connects it to the tiles and the agent.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { Agent } from "./agent.ts";
import { getTodaysEvents } from "./calendar.ts";
import { findAddresses, getAir, getDepartures, getWeather, type Home } from "./city.ts";
import { fillUrl, readFeed } from "./feeds.ts";
import { FRAME_CSP, framedTile } from "./frame.ts";
import { FIRST_BUILD } from "./prompt.ts";
import { type Size, TileStore } from "./tiles.ts";
import { TrialRoom } from "./trial.ts";

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "127.0.0.1";
const MAX_BODY_BYTES = 20_000;
const PAGE_CSP = "default-src 'self'; img-src 'self' data:; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'";
const FILE_TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
const PAGE_FILES = ["index.html", "app.js", "frames.js", "style.css", "theme.css"];

const store = new TileStore(process.env.DATA_DIR ?? "data");
const trials = new TrialRoom();
const agent = new Agent(store, trials);

class UserError extends Error {}

function requireHome(): Home {
  if (!store.home) throw new UserError("Choose an address first");
  return store.home;
}

/** What the page needs often: the tiles, and what the agent is doing. */
function getBoard() {
  if (!store.home) return { home: null };
  const describe = <T extends { id: string; version: number }>(shown: T) => {
    const { html, sourceUrl, ...tile } = store.read(shown.id, shown.version);
    return { ...tile, ...shown };
  };
  const trial = trials.current;
  return {
    home: store.home,
    tiles: store.placements.map(describe),
    canUndo: store.canUndo,
    agent: agent.activity,
    trial: trial ? describe(trial) : null,
  };
}

/** The tiles we write ourselves. One failing source must not hide the others. */
async function getCity() {
  const home = requireHome();
  const weather = await getWeather(home);
  const settle = async <T>(work: Promise<T>) =>
    work.then((data) => ({ data }), (error: Error) => ({ error: error.message }));
  const mcpUrl = process.env.CALENDAR_MCP_URL;
  const [air, departures, calendar] = await Promise.all([
    settle(getAir(home)),
    settle(getDepartures(home)),
    mcpUrl ? settle(getTodaysEvents(mcpUrl, home.timezone)) : { data: undefined },
  ]);
  return { weather, air, departures, calendar };
}

async function startAgent(request: string, askedByUser: boolean): Promise<void> {
  const home = requireHome();
  if (askedByUser && (await agent.steer(request))) return;
  if (agent.activity.busy) throw new UserError("The agent is still busy. Try again in a moment");
  const [weather, air, stops] = await Promise.all([
    getWeather(home),
    getAir(home),
    getDepartures(home).catch(() => undefined), // useful to the agent, but not worth failing for
  ]);
  void agent.run({ home, facts: { weather, air, stops }, request, askedByUser });
}

async function getTileData(id: string, version: number) {
  const home = requireHome();
  const { sourceUrl, refreshSeconds } = store.read(id, version);
  const url = fillUrl(sourceUrl, home);
  const { data, fetchedAt, stale } = await readFeed(url, refreshSeconds);
  return { data, fetchedAt, stale };
}

function changeTile({ id, action, size }: { id: string; action: string; size?: Size }): void {
  const placement = store.placements.find((tile) => tile.id === id);
  if (!placement) throw new UserError("That tile is no longer there");
  store.checkpoint();
  if (action === "remove") {
    const { title } = store.read(id, placement.version);
    store.remove(id);
    store.setPreferences([...store.preferences, `Don't show "${title}"`]);
  } else if (action === "resize" && (size === "small" || size === "wide" || size === "tall")) {
    store.resize(id, size);
    store.pin(id, true);
  } else if (action === "pin") {
    store.pin(id, !placement.pinned);
  } else {
    throw new UserError("Unknown change");
  }
}

type Handler = (input: any) => unknown;

const getRoutes: Record<string, Handler> = {
  "/api/board": getBoard,
  "/api/city": getCity,
  "/api/addresses": ({ q }) => findAddresses(String(q ?? "")),
  "/api/tile-data": ({ id, version }) => getTileData(id, Number(version)),
};

const postRoutes: Record<string, Handler> = {
  "/api/home": async ({ label, city, country, lat, lon }) => {
    if (agent.activity.busy) throw new UserError("Stop the agent before moving to another city");
    if (![label, city, country].every((text) => typeof text === "string") || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      throw new UserError("That isn't an address");
    }
    const place = { label, city, country, lat, lon };
    const { timezone } = await getWeather(place);
    store.setHome({ ...place, timezone });
    if (!store.placements.length) await startAgent(FIRST_BUILD, false);
  },
  "/api/build": () => startAgent(FIRST_BUILD, false),
  "/api/ask": ({ text }) => {
    if (typeof text !== "string" || !text.trim()) throw new UserError("Say what you'd like to change");
    return startAgent(text.trim().slice(0, 1_000), true);
  },
  "/api/stop": () => agent.stop(),
  "/api/tile": changeTile,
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
    return sendJson(response, 200, result ?? {});
  }
  if (request.method !== "GET") return sendJson(response, 405, { error: "Not allowed" });
  if (Object.hasOwn(getRoutes, url.pathname)) return sendJson(response, 200, await getRoutes[url.pathname]!(query));
  if (url.pathname === "/frame") {
    const { html } = store.read(query.id ?? "", Number(query.version));
    return send(response, 200, "text/html", framedTile(html, query.theme === "day" ? "day" : "night"), FRAME_CSP);
  }

  const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  if (!PAGE_FILES.includes(file)) return sendJson(response, 404, { error: "Not found" });
  const content = await readFile(new URL(`../public/${file}`, import.meta.url), "utf8");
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

function send(response: ServerResponse, status: number, type: string, body: string, csp: string): void {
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
}).listen(PORT, HOST, () => console.log(`Life Dashboard is on http://${HOST}:${PORT}`));
