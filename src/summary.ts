// The day in a few spoken sentences. Written here and not by the AI model, because it includes the calendar.

import type { CalendarEvent } from "./calendar.ts";
import type { Departure, Home } from "./city.ts";
import { type CityFacts, readCityFacts, readFeed } from "./feeds.ts";

const MAX_EVENTS = 5;
const MAX_TITLE = 80;

export type DayFacts = CityFacts & { events?: CalendarEvent[] | "unreachable" };

/** Only covers the built-in tiles in `shown`, so what a person removed isn't read out either. */
export async function summariseDay(home: Home, shown: readonly string[]): Promise<string[]> {
  const [{ weather, air, stops }, events] = await Promise.all([
    readCityFacts(home),
    readFeed("home:calendar", home, 60).then(({ data }) => (data as { events: CalendarEvent[] } | undefined)?.events, () => "unreachable" as const),
  ]);
  const ifShown = <T>(id: string, fact: T) => (shown.includes(id) ? fact : undefined);
  const facts = {
    weather: ifShown("weather", weather),
    air: ifShown("air", air),
    stops: ifShown("departures", stops),
    events: ifShown("calendar", events),
  };
  return describeDay(home, facts, new Date());
}

export function describeDay({ city, timezone }: Home, { weather, air, stops, events }: DayFacts, now: Date): string[] {
  const hour = Number(now.toLocaleString("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }));
  const date = now.toLocaleDateString("en-GB", { timeZone: timezone, weekday: "long", day: "numeric", month: "long" });
  const sentences = [`Good ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}. It's ${date} in ${city}.`];

  if (weather) {
    const { summary, temperature, feelsLike, high, low, rainChance } = weather;
    sentences.push(`${summary}, ${degrees(temperature)} degrees, and it feels like ${degrees(feelsLike)}.`);
    sentences.push(`Today's high is ${degrees(high)} and the low is ${degrees(low)}.`);
    if (rainChance >= 20) sentences.push(`There's a ${rainChance} percent chance of rain${rainChance >= 50 ? ", so take an umbrella" : ""}.`);
  }
  if (air) sentences.push(`Air quality is ${air.level.toLowerCase()}.`);
  if (events) sentences.push(...describeEvents(events, timezone, now));

  // The data can be a few minutes old, so skip what has left.
  const isComing = ({ due }: Departure) => new Date(due) >= now;
  const stop = stops?.find(({ departures }) => departures.some(isComing));
  if (stop) {
    const { line, destination, due } = stop.departures.find(isComing)!;
    const minutes = Math.floor((Date.parse(due) - now.getTime()) / 60_000);
    const when = minutes < 1 ? "due now" : `in ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
    // Stop letters, such as "(H)", are for finding the stop on the street.
    sentences.push(`The next departure from ${stop.name.replace(/ \(\w+\)$/, "")} is the ${line} to ${destination}, ${when}.`);
  }
  return sentences;
}

function describeEvents(events: CalendarEvent[] | "unreachable", timezone: string, now: Date): string[] {
  if (events === "unreachable") return ["I couldn't reach your calendar."];
  const allDay = events.filter((event) => event.allDay);
  const left = events.filter((event) => !event.allDay && new Date(event.end) > now);
  const name = ({ title }: CalendarEvent) => title.slice(0, MAX_TITLE);
  const timed = left.slice(0, MAX_EVENTS).map((event) =>
    new Date(event.start) <= now ? `${name(event)}, until ${timeOf(event.end, timezone)}` : `${name(event)} at ${timeOf(event.start, timezone)}`,
  );
  const more = left.length - timed.length;
  return [
    ...(allDay.length ? [`All day: ${allDay.slice(0, MAX_EVENTS).map(name).join(", and ")}.`] : []),
    left.length ? `You have ${left.length} ${left.length === 1 ? "event" : "events"} left today.` : "There's nothing left in your calendar today.",
    ...timed.map((event) => `${event}.`),
    ...(more ? [`And ${more} more.`] : []),
  ];
}

/** "2:30 PM", and "9 AM" on the hour. */
function timeOf(time: string, timezone: string): string {
  return new Date(time).toLocaleTimeString("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).replace(":00", "");
}

const degrees = (value: number) => String(Math.round(value)).replace("-", "minus ");
