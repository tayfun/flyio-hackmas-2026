import assert from "node:assert/strict";
import { test } from "node:test";
import { describeDay } from "../src/summary.ts";

const home = { label: "", city: "London", country: "United Kingdom", lat: 51.5, lon: -0.1, timezone: "Europe/London" };
const event = (title: string, start: string, end: string, allDay = false) => ({ title, url: "", location: "Secret Street", start, end, allDay });
const departure = (line: string, due: string) => ({ line, colour: "", textColour: "", destination: "Blackwall", due });
const now = new Date("2026-12-28T14:00:00Z");

test("covers the weather, what's left in the calendar and the next departure", () => {
  const text = describeDay(home, {
    weather: { timezone: "", isDay: true, temperature: -2.6, feelsLike: -6, summary: "Overcast", high: 1, low: -4, rainChance: 60, windKmh: 5, snowDepthCm: 0 },
    air: { usAqi: 20, pm25: 3, level: "Good" },
    stops: [{ name: "Tower Hill (H)", url: "", metres: 100, mode: "bus", departures: [departure("42", "2026-12-28T13:59:00Z"), departure("15", "2026-12-28T14:01:30Z")] }],
    events: [
      event("Mum's birthday", "2026-12-28", "2026-12-29", true),
      event("Breakfast", "2026-12-28T08:00:00Z", "2026-12-28T09:00:00Z"),
      event("Review", "2026-12-28T13:30:00Z", "2026-12-28T14:30:00Z"),
      event("Dentist", "2026-12-28T16:00:00Z", "2026-12-28T16:30:00Z"),
    ],
  }, now).join(" ");
  assert.equal(text.replace(/\s/g, " "), "Good afternoon. It's Monday 28 December in London. Overcast, minus 3 degrees, and it feels like minus 6. " +
    "Today's high is 1 and the low is minus 4. There's a 60 percent chance of rain, so take an umbrella. Air quality is good. " +
    "All day: Mum's birthday. You have 2 events left today. Review, until 2:30 PM. Dentist at 4 PM. " +
    "The next departure from Tower Hill is the 15 to Blackwall, in 1 minute.");
});

test("leaves out what's missing, but says so when the calendar can't be reached", () => {
  assert.equal(describeDay(home, {}, now).join(" "), "Good afternoon. It's Monday 28 December in London.");
  assert.match(describeDay(home, { events: [] }, now).join(" "), /nothing left in your calendar/);
  assert.match(describeDay(home, { events: "unreachable" }, now).join(" "), /couldn't reach your calendar/);
});
