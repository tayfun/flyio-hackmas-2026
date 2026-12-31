// Fresh data for tiles. Data is cached, so several open pages cause one request.

import { getTodaysEvents } from "./calendar.ts";
import { type Air, getAir, getDepartures, getWeather, type Home, type Stop, type Weather } from "./city.ts";
import { type Fetched, fetchPublic } from "./fetcher.ts";
import { list } from "./list.ts";

export type Feed = Fetched & { fetchedAt: string; stale: boolean };

export const LIST_SOURCE = "home:list";

/** Sources a public URL can't give, because they need the exact address, a connector or our own work. */
const homeSources: Record<string, (home: Home) => Promise<unknown>> = {
  "home:clock": async ({ timezone, city }) => ({ timezone, city }),
  "home:weather": getWeather,
  "home:air": getAir,
  "home:departures": getDepartures,
  [LIST_SOURCE]: async ({ timezone }) => ({ timezone, items: list.items }),
  "home:calendar": async ({ timezone }) => {
    const mcpUrl = process.env.CALENDAR_MCP_URL;
    return mcpUrl ? { timezone, events: await getTodaysEvents(mcpUrl, timezone) } : undefined;
  },
};

/** The agent may draw private data, but never sees it. It gets this example instead. */
const privateExamples: Record<string, unknown> = {
  "home:calendar": {
    timezone: "Europe/London",
    events: [{ title: "Dentist", url: "https://calendar.google.com/calendar/event?eid=example", location: "12 High Street", start: "2026-01-05T09:30:00Z", end: "2026-01-05T10:00:00Z", allDay: false }],
  },
};

/** Pages ask again on the same timer the data is cached for, so without this they'd often come just too early. */
const EARLY_MS = 5_000;

const latest = new Map<string, { feed: Feed; askedAt: number }>();

/** Fills in where and when, so the agent never needs the exact address. */
export function fillUrl(template: string, home: Home): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: home.timezone }).format(new Date());
  return template
    .replaceAll("{lat}", home.lat.toFixed(4))
    .replaceAll("{lon}", home.lon.toFixed(4))
    .replaceAll("{today}", today);
}

/** If the source is down, returns the last good data marked as stale. */
export async function readFeed(sourceUrl: string, home: Home, refreshSeconds: number): Promise<Feed> {
  const url = fillUrl(sourceUrl, home);
  const isHomeSource = Object.hasOwn(homeSources, url);
  const key = isHomeSource ? `${url} ${home.lat},${home.lon}` : url;
  const known = latest.get(key);
  if (known && url !== LIST_SOURCE && Date.now() - known.askedAt < refreshSeconds * 1000 - EARLY_MS) return known.feed;
  const askedAt = Date.now(); // not when the answer came, or a slow source would be asked less often
  try {
    const fetched = isHomeSource
      ? { contentType: "application/json", data: await homeSources[url]!(home) }
      : await fetchPublic(url);
    const feed = { ...fetched, fetchedAt: new Date().toISOString(), stale: false };
    latest.set(key, { feed, askedAt });
    return feed;
  } catch (error) {
    if (known) return { ...known.feed, stale: true };
    throw error;
  }
}

export async function readWeather(home: Home): Promise<Weather> {
  return (await readFeed("home:weather", home, 600)).data as Weather;
}

export type CityFacts = { weather?: Weather; air?: Air; stops?: Stop[] };

/** Today's numbers for the agent. Usually the page has just loaded them. A missing one isn't worth failing for. */
export async function readCityFacts(home: Home): Promise<CityFacts> {
  const read = (source: string) => readFeed(source, home, 600).then(({ data }) => data as any, () => undefined);
  const [weather, air, stops] = await Promise.all([read("home:weather"), read("home:air"), read("home:departures")]);
  return { weather, air, stops };
}

export function isPrivate(sourceUrl: string): boolean {
  return Object.hasOwn(privateExamples, sourceUrl);
}

/**
 * Whether an address appears in the data. Tiles may only load photos that do: any other address could have been
 * put together by the tile to carry something out.
 */
export function mentions(data: unknown, url: string): boolean {
  const text = typeof data === "string" ? data : JSON.stringify(data ?? null);
  return text.replaceAll("&amp;", "&").replaceAll("\\/", "/").includes(url);
}

/** What the agent may see of a source. */
export async function readForAgent(sourceUrl: string, home: Home): Promise<Fetched> {
  if (isPrivate(sourceUrl)) return { contentType: "application/json, an invented example", data: privateExamples[sourceUrl] };
  return readFeed(sourceUrl, home, 60);
}
