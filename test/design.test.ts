import assert from "node:assert/strict";
import { test } from "node:test";
import { contrast, type Design, lookOf } from "../src/design.ts";

const unreadable: Design = {
  name: "Fog", titleFont: "mono", pattern: "grid", panels: "solid", radius: 400,
  day: { background: ["#cccccc"], panel: "#dddddd", ink: "#cccccc", accents: ["#dddddd"] },
  night: { background: ["#111111", "#222222"], panel: "#101010", ink: "#202020", accents: ["#101010", "#ff0000"] },
};

test("text stays readable, whatever colours were chosen", () => {
  for (const design of [undefined, unreadable]) {
    for (const theme of ["day", "night"] as const) {
      const { variables: v } = lookOf(design, theme);
      assert.ok(contrast(v["--ink"]!, v["--panel"]!) >= 7);
      assert.ok(contrast(v["--muted"]!, v["--panel"]!) >= 4.5);
      assert.ok(contrast(v["--accent"]!, v["--panel"]!) >= 3);
      assert.ok(contrast(v["--on-accent"]!, v["--accent"]!) >= 4.5);
    }
  }
  assert.equal(lookOf(unreadable, "day").variables["--radius"], "32px");
});

test("only plain colours get into the page's styles", () => {
  const design = { ...unreadable, day: { ...unreadable.day, background: ["red; } body { display: none"] } };
  assert.throws(() => lookOf(design, "day"), /isn't a colour/);
});
