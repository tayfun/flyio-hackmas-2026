import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { BUILT_IN_IDS, readBuiltIn } from "../src/built-in.ts";
import { fillUrl, readFeed, readForAgent, mentions } from "../src/feeds.ts";
import { checkUrl } from "../src/fetcher.ts";

const home = { label: "", city: "London", country: "United Kingdom", lat: 51.5, lon: -0.1, timezone: "Europe/London" };

test("each home gets its own data from the same home: source", async () => {
  const delhi = { ...home, city: "New Delhi", timezone: "Asia/Kolkata", lat: 28.6, lon: 77.2 };
  assert.deepEqual((await readFeed("home:clock", home, 60)).data, { timezone: "Europe/London", city: "London" });
  assert.deepEqual((await readFeed("home:clock", delhi, 60)).data, { timezone: "Asia/Kolkata", city: "New Delhi" });
});

test("a page that asks once a minute gets new data each time, however slow the source", async () => {
  mock.timers.enable({ apis: ["Date"], now: 0 });
  const source = mock.method(globalThis, "fetch", async () => {
    mock.timers.tick(10_000);
    return Response.json({ current: { us_aqi: 20, pm2_5: 3 } });
  });
  try {
    await readFeed("home:air", home, 60);
    mock.timers.setTime(30_000);
    await readFeed("home:air", home, 60);
    assert.equal(source.mock.callCount(), 1);
    mock.timers.setTime(59_900);
    await readFeed("home:air", home, 60);
    assert.equal(source.mock.callCount(), 2);
  } finally {
    mock.restoreAll();
    mock.timers.reset();
  }
});

test("the agent gets an invented calendar, without the real one being read", async () => {
  process.env.CALENDAR_MCP_URL = "http://127.0.0.1:1/unreachable";
  const { data } = await readForAgent("home:calendar", home);
  assert.match(JSON.stringify(data), /Dentist/);
  await assert.rejects(readFeed("home:calendar", home, 60));
});

test("every built-in tile has a page where its data can be checked", () => {
  for (const id of BUILT_IN_IDS.filter((id) => id !== "list")) checkUrl(fillUrl(readBuiltIn(id).sourcePage ?? "", home));
});

test("unknown home: sources are refused", async () => {
  await assert.rejects(readFeed("home:secrets", home, 60), /Only https/);
});

test("tiles may only load photos whose address is in their data", () => {
  const html = '<img src="https://a.example/1.jpg?w=1&amp;h=2">';
  assert.ok(mentions(html, "https://a.example/1.jpg?w=1&h=2"));
  assert.ok(mentions({ items: [{ photo: "https://a.example/2.jpg" }] }, "https://a.example/2.jpg"));
  assert.ok(mentions('{"photo":"https:\\/\\/a.example\\/3.jpg"', "https://a.example/3.jpg"));
  assert.ok(!mentions(html, "https://a.example/1.jpg?w=1&h=2&near=51.5,-0.1"));
  assert.ok(!mentions(undefined, "https://a.example/1.jpg"));
});
