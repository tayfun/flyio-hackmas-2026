// A stand-in for the Google Calendar connector, with invented events for the next 7 days.
// It answers `list_events` the way Google's Calendar MCP server does, so the app can't tell.

import { createServer } from "node:http";

type Entry = [start: string, end: string, summary: string, location?: string];

const DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// By day of the week, from Sunday, so an event stays on its date as the days pass.
const WEEK: Entry[][] = [
  [
    ["09:30", "10:30", "Run with Sam", "Riverside path"],
    ["12:30", "14:30", "Lunch with Mum and Dad", "Their place"],
    ["16:00", "17:00", "Repot the poor basil"],
    ["19:30", "21:30", "Film night", "Priya's flat"],
  ],
  [
    ["09:30", "09:45", "Team stand-up", "Video call"],
    ["11:00", "12:00", "Quarterly planning", "Meeting room 2"],
    ["13:00", "13:45", "Lunch with Priya", "Corner Café"],
    ["15:30", "16:00", "Call the plumber about that noise"],
    ["18:30", "19:30", "Yoga", "Community centre"],
  ],
  [
    ["08:15", "08:45", "Dentist check-up", "Dental clinic"],
    ["10:00", "11:00", "Design review", "Video call"],
    ["14:00", "14:30", "One-to-one with Alex"],
    ["19:00", "21:00", "Pub quiz: defend the title", "The Crown"],
  ],
  [
    ["09:30", "09:45", "Team stand-up", "Video call"],
    ["12:00", "13:00", "Swim", "Leisure centre"],
    ["15:00", "16:00", "Customer interview", "Video call"],
    ["17:45", "18:15", "Collect parcel", "Post office"],
    ["20:00", "21:00", "Spanish class", "Online"],
  ],
  [
    ["10:00", "11:30", "Workshop: next year's roadmap", "Meeting room 1"],
    ["13:00", "13:30", "Walk with Alex", "The park"],
    ["16:00", "16:30", "Demo rehearsal", "Video call"],
    ["19:30", "22:30", "Dinner with the old flatmates", "Noodle bar"],
  ],
  [
    ["09:00", "09:30", "Coffee with Jo", "Station café"],
    ["11:00", "11:45", "Haircut", "High street"],
    ["14:00", "15:00", "Focus time: no meetings"],
    ["16:30", "17:00", "Weekly wrap-up", "Video call"],
    ["20:00", "22:00", "Live jazz", "The Blue Room"],
  ],
  [
    ["10:00", "11:00", "Farmers' market", "Town square"],
    ["12:30", "14:00", "Brunch with Sam", "Corner Café"],
    ["15:00", "17:00", "Museum: last week of the exhibition", "City museum"],
    ["18:30", "19:00", "Call Grandma"],
  ],
];

/** Events between two local times, such as "2026-12-28T00:00:00". */
export function listEvents(startTime: string, endTime: string, timeZone: string, now = new Date()) {
  return Array.from({ length: DAYS }, (_, day) => eventsOn(new Date(now.getTime() + day * DAY_MS), timeZone))
    .flat()
    .filter(({ start, end }) => end.dateTime.slice(0, 19) > startTime && start.dateTime.slice(0, 19) < endTime);
}

function eventsOn(day: Date, timeZone: string) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone }).format(day);
  const at = (time: string) => ({ dateTime: `${date}T${time}:00${offsetOn(day, timeZone)}`, timeZone });
  return WEEK[new Date(date).getUTCDay()]!.map(([start, end, summary, location]) => ({
    summary, location, status: "confirmed", start: at(start), end: at(end),
  }));
}

/** Such as "+05:30". */
function offsetOn(day: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "longOffset" }).formatToParts(day);
  return parts.find(({ type }) => type === "timeZoneName")!.value.replace("GMT", "") || "+00:00";
}

export const mockCalendar = createServer(async (request, response) => {
  let reply: object;
  try {
    const { id, method, params } = JSON.parse((await request.toArray()).join(""));
    if (method !== "tools/call" || params.name !== "list_events") throw new Error("Only list_events is mocked");
    const { startTime, endTime, timeZone } = params.arguments;
    const events = listEvents(startTime, endTime, timeZone);
    reply = { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify({ events }) }] } };
  } catch (error) {
    reply = { jsonrpc: "2.0", id: null, error: { code: -32600, message: (error as Error).message } };
  }
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(reply));
});

if (process.argv[1] === import.meta.filename) mockCalendar.listen(Number(process.env.PORT ?? 8090), "127.0.0.1");
