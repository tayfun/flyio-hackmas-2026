// What the agent is doing stays in view while new tiles take the page down to the bottom.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, startApp } from "./browser.ts";

// Pretends that the agent is at work, and keeps the last tile back until `arrived` is true.
const PRETEND = `
  window.busy = true;
  window.arrived = false;
  const realFetch = window.fetch;
  window.fetch = async (url, options) => {
    const response = await realFetch(url, options);
    if (!String(url).includes("/api/board")) return response;
    const board = await response.json();
    board.agent = busy ? { busy, status: "Building a tile", reply: "" } : { busy, status: "", reply: "Done" };
    if (!arrived) board.tiles.pop();
    return Response.json(board);
  };`;

const topOf = (selector: string) => `Math.round([...document.querySelectorAll("${selector}")].at(-1).getBoundingClientRect().top)`;

test("the agent's status stays at the top of the screen while it works", async (t) => {
  const address = await startApp(t, 8093);
  const sizes = [
    { name: "desktop", width: 1100, height: 700 },
    { name: "phone", width: 390, height: 800 },
  ];
  await Promise.all(sizes.map(async ({ name, ...size }) => {
    const page = await openPage(t, address, { ...size, before: PRETEND });
    await page.until(`document.querySelectorAll("#tiles .tile").length > 2`);
    assert.ok((await page.run(topOf("#agent"))) > 100, `${name}: starts in its own place`);

    await page.run("arrived = true");
    await page.until(`document.querySelector(".backdrop")`);
    await page.until(`!document.querySelector(".backdrop")`);
    assert.ok((await page.run("scrollY")) > 100, `${name}: the page went down to the new tile`);
    assert.equal(await page.run(topOf("#agent")), 10, `${name}: the status came along`);
    assert.ok((await page.run(topOf("#tiles .tile"))) >= 60, `${name}: it doesn't cover the new tile`);
    const atStop = `(({ x, y, width, height }) => document.elementFromPoint(x + width / 2, y + height / 2).id)(document.getElementById("stop").getBoundingClientRect())`;
    assert.equal(await page.run(atStop), "stop", `${name}: Stop can be clicked`);

    await page.run("busy = false");
    await page.until(`!document.getElementById("agent").classList.contains("busy")`);
    assert.ok((await page.run(topOf("#agent"))) < 0, `${name}: back in its own place when done`);
  }));
});
