// The departures tile counts down by itself between refreshes. It's opened on its own, so the test can play the page's part.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, startApp } from "./browser.ts";

// With no page around it, what the tile tells the page would come back to it as data.
const IGNORE_OWN_MESSAGES = `addEventListener("message", (event) => event.data.kind && event.stopImmediatePropagation());`;

test("departures count down, leave, and make room for the next one", async (t) => {
  const address = await startApp(t, 8095);
  const page = await openPage(t, `${address}/frame?id=departures&version=0&theme=day`, { width: 300, height: 400, before: IGNORE_OWN_MESSAGES });
  const rows = `[...document.querySelectorAll(".row")].map((row) => [...row.children].map((part) => part.textContent).join(" ")).join(", ")`;
  const send = (data: string) => page.run(`postMessage({ dash: true, data: ${data} }, "*")`);
  await page.until(`document.readyState === "complete" && globalThis.dash`);

  await send(`[{ name: "Bank", url: "https://tfl.gov.uk/", metres: 80, departures: [["A", -26], ["B", 64], ["C", 200], ["D", 400]].map(([line, seconds]) =>
    ({ line, colour: "red", textColour: "white", destination: "Ealing", due: new Date(Date.now() + seconds * 1000).toISOString() })) }]`);
  await page.until(`${rows} === "A Ealing due, B Ealing 1 min, C Ealing 3 min"`, 3);
  await page.until(`${rows} === "B Ealing due, C Ealing 3 min, D Ealing 6 min"`, 10);

  await send("[]");
  await page.until(`document.body.innerText.includes("Nothing is due")`, 3);
  await send("undefined");
  await page.until(`document.body.innerText.includes("No live transport source")`, 3);
  assert.equal(await page.run(rows), "");
});
