// Fresh data for agent tiles. Data is cached, so several open pages cause one request.

import type { Home } from "./city.ts";
import { type Fetched, fetchPublic } from "./fetcher.ts";
import type { Tile } from "./tiles.ts";

export type Feed = Fetched & { fetchedAt: string; stale: boolean };

const latest = new Map<string, Feed>();

/** Fills in where and when, so the agent never needs the exact address. */
export function fillUrl(template: string, home: Home): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: home.timezone }).format(new Date());
  return template
    .replaceAll("{lat}", home.lat.toFixed(4))
    .replaceAll("{lon}", home.lon.toFixed(4))
    .replaceAll("{today}", today);
}

/** If the source is down, returns the last good data marked as stale. */
export async function readFeed(url: string, refreshSeconds: Tile["refreshSeconds"]): Promise<Feed> {
  const known = latest.get(url);
  if (known && Date.now() - Date.parse(known.fetchedAt) < refreshSeconds * 1000) return known;
  try {
    const feed = { ...(await fetchPublic(url)), fetchedAt: new Date().toISOString(), stale: false };
    latest.set(url, feed);
    return feed;
  } catch (error) {
    if (known) return { ...known, stale: true };
    throw error;
  }
}
