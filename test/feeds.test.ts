import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN_IDS, readBuiltIn } from "../src/built-in.ts";
import { fillUrl, readFeed, readForAgent } from "../src/feeds.ts";
import { checkUrl } from "../src/fetcher.ts";

const home = { label: "", city: "London", country: "United Kingdom", lat: 51.5, lon: -0.1, timezone: "Europe/London" };

test("each home gets its own data from the same home: source", async () => {
  const delhi = { ...home, city: "New Delhi", timezone: "Asia/Kolkata", lat: 28.6, lon: 77.2 };
  assert.deepEqual((await readFeed("home:clock", home, 60)).data, { timezone: "Europe/London", city: "London" });
  assert.deepEqual((await readFeed("home:clock", delhi, 60)).data, { timezone: "Asia/Kolkata", city: "New Delhi" });
});

test("the agent gets an invented calendar, without the real one being read", async () => {
  process.env.CALENDAR_MCP_URL = "http://127.0.0.1:1/unreachable";
  const { data } = await readForAgent("home:calendar", home);
  assert.match(JSON.stringify(data), /Dentist/);
  await assert.rejects(readFeed("home:calendar", home, 60));
});

test("every built-in tile has a page where its data can be checked", () => {
  for (const id of BUILT_IN_IDS) checkUrl(fillUrl(readBuiltIn(id).sourcePage ?? "", home));
});

test("unknown home: sources are refused", async () => {
  await assert.rejects(readFeed("home:secrets", home, 60), /Only https/);
});
