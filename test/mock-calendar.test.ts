import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { listEvents, mockCalendar } from "../mock/calendar.ts";
import { getTodaysEvents } from "../src/calendar.ts";

test("has 4 or 5 events on each of the next 7 days, then none", () => {
  const now = new Date("2026-12-28T10:00:00Z");
  const counts = Array.from({ length: 8 }, (_, day) => {
    const date = new Date(now.getTime() + day * 86_400_000).toISOString().slice(0, 10);
    return listEvents(`${date}T00:00:00`, `${date}T23:59:59`, "Europe/London", now).length;
  });
  assert.ok(counts.slice(0, 7).every((count) => count === 4 || count === 5), String(counts));
  assert.equal(counts[7], 0);
});

test("the app reads the mock like the real calendar, in the city's own time", async (t) => {
  await new Promise<void>((ready) => mockCalendar.listen(0, "127.0.0.1", ready));
  t.after(() => mockCalendar.close());
  const events = await getTodaysEvents(`http://127.0.0.1:${(mockCalendar.address() as AddressInfo).port}`, "Asia/Kolkata");
  assert.ok(events.length >= 4);
  assert.ok(events.every(({ title, start }) => title && start.endsWith("+05:30")));
});
