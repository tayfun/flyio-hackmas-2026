// The tiles every dashboard starts with. They are ordinary tiles that we wrote instead of the
// agent, so they can be changed, moved and removed like any other. They are always version 0.

import { readFileSync } from "node:fs";
import { hasDepartures, type Home } from "./city.ts";
import type { Placement, Size, Tile } from "./tiles.ts";

function builtIn(id: string, size: Size, details: Omit<Tile, "id" | "reason" | "html">): { size: Size; tile: Tile } {
  const html = readFileSync(new URL(`./built-in/${id}.html`, import.meta.url), "utf8");
  return { size, tile: { id, reason: "", html, ...details } };
}

const BUILT_IN = [
  builtIn("clock", "wide", {
    title: "Time", freshness: "live", sourceUrl: "home:clock", sourceName: "",
    sourcePage: "https://time.is/", refreshSeconds: 3600,
  }),
  builtIn("weather", "small", {
    title: "Weather", freshness: "live", sourceUrl: "home:weather", sourceName: "Open-Meteo",
    sourcePage: "https://open-meteo.com/en/docs?latitude={lat}&longitude={lon}&timezone=auto&forecast_days=1&current=temperature_2m,apparent_temperature&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max", refreshSeconds: 600,
  }),
  builtIn("departures", "tall", {
    title: "Next departures", freshness: "live", sourceUrl: "home:departures", sourceName: "Transport for London",
    sourcePage: "https://tfl.gov.uk/tube-dlr-overground/status/", refreshSeconds: 60,
  }),
  builtIn("calendar", "tall", {
    title: "Today", freshness: "live", sourceUrl: "home:calendar", sourceName: "Your calendar",
    sourcePage: "https://calendar.google.com/calendar/r/day", refreshSeconds: 60,
  }),
  builtIn("air", "small", {
    title: "Air quality", freshness: "live", sourceUrl: "home:air", sourceName: "Open-Meteo",
    sourcePage: "https://open-meteo.com/en/docs/air-quality-api?latitude={lat}&longitude={lon}&current=us_aqi,pm2_5", refreshSeconds: 600,
  }),
  builtIn("list", "tall", {
    title: "Reminders and to-dos", freshness: "live", sourceUrl: "home:list", sourceName: "",
    refreshSeconds: 3600, // the page also loads it after every change
  }),
];

export const BUILT_IN_IDS = BUILT_IN.map(({ tile }) => tile.id);

export function readBuiltIn(id: string): Tile {
  const found = BUILT_IN.find(({ tile }) => tile.id === id);
  if (!found) throw new Error(`There is no built-in tile called ${id}`);
  return found.tile;
}

/** Appears when there's something on the list. */
export const LIST_TILE: Placement = { id: "list", version: 0, size: "tall", pinned: false };

/** The other built-in tiles, if they have something to show at this address. */
export function startingTiles(home: Home): Placement[] {
  const useful = BUILT_IN.filter(({ tile }) => tile.id !== LIST_TILE.id && (tile.id !== "departures" || hasDepartures(home)));
  return useful.map(({ size, tile }) => ({
    id: tile.id,
    version: 0,
    size,
    pinned: false,
    ...(tile.id === "departures" && { picture: "New Routemaster" }), // London is the only city with departures
  }));
}
