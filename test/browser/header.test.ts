// The header can be folded to the greeting and the text box, and stays that way.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, startApp } from "./browser.ts";

// Notes the header's height at every frame, to catch a header that opens or jumps while loading.
const WATCH = `
  window.heights = new Set();
  const watch = () => {
    const header = [...document.querySelectorAll("#hero, #skeleton .hero")].find((one) => one.offsetHeight);
    if (header) heights.add(header.offsetHeight);
    requestAnimationFrame(watch);
  };
  watch();`;
const LOADED = `document.querySelectorAll("#tiles .tile").length > 2`;
const HEIGHT = `document.getElementById("hero").offsetHeight`;
const isShown = (id: string) => `document.getElementById("${id}").checkVisibility()`;

test("the header folds, and is still folded after loading again", async (t) => {
  const address = await startApp(t, 8094);
  const sizes = [
    { name: "desktop", width: 1100, height: 800, folded: 100 },
    { name: "phone", width: 390, height: 800, folded: 160 },
  ];
  await Promise.all(sizes.map(async ({ name, folded, ...size }) => {
    const page = await openPage(t, address, { ...size, before: WATCH });
    await page.until(LOADED);
    const fold = async () => {
      await page.run(`document.getElementById("fold").click()`);
      await page.until(`document.getAnimations().some(({ effect }) => effect.pseudoElement === "::view-transition-group(tiles)")`, 5);
      await page.until(`!("folding" in document.documentElement.dataset)`, 5);
    };
    const open = await page.run(HEIGHT);
    assert.ok(open >= 300, `${name}: room for the photo`);
    assert.deepEqual(await page.run("[...heights]"), [open], `${name}: doesn't jump while loading`);

    await fold();
    const small = await page.run(HEIGHT);
    assert.ok(small <= folded, `${name}: folded to ${small}px`);
    assert.deepEqual(await page.run(`[${isShown("greeting")}, ${isShown("request")}, ${isShown("city")}]`), [true, true, false], name);

    await page.run("window.isOld = true; location.reload()");
    await page.until(`!window.isOld && ${LOADED}`);
    assert.deepEqual(await page.run("[...heights]"), [small], `${name}: loads folded`);

    await fold();
    assert.equal(await page.run(HEIGHT), open, `${name}: opens again`);
  }));
});
