import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BUILT_IN_IDS } from "../src/built-in.ts";
import { hides, type Tile, TileStore } from "../src/tiles.ts";

const london = { label: "London", city: "London", country: "United Kingdom", lat: 51.5, lon: -0.1, timezone: "Europe/London" };
const delhi = { label: "Delhi", city: "New Delhi", country: "India", lat: 28.6, lon: 77.2, timezone: "Asia/Kolkata" };
const tile = (id: string, html = "<p>1</p>"): Tile => ({
  id, html, title: id, reason: "", freshness: "live", sourceUrl: "https://example.com", sourceName: "", refreshSeconds: 60,
});

// The list only appears when there is something on it.
const STARTING_IDS = BUILT_IN_IDS.filter((id) => id !== "list");

function newStore() {
  const folder = mkdtempSync(join(tmpdir(), "tiles-"));
  const store = new TileStore(folder);
  store.setHome(london);
  for (const id of BUILT_IN_IDS) store.remove(id);
  return { folder, store };
}

test("undo brings back a removed tile, an old version and an old size", () => {
  const { store } = newStore();
  store.show("bus", store.addVersion(tile("bus")), "small");
  store.checkpoint();
  store.show("bus", store.addVersion(tile("bus", "<p>2</p>")), "wide");
  store.checkpoint();
  store.remove("bus");
  store.setPreferences(["No buses"]);

  store.undo();
  assert.deepEqual(store.preferences, []);
  assert.deepEqual(store.placements, [{ id: "bus", version: 2, size: "wide", pinned: false }]);
  store.undo();
  assert.deepEqual(store.placements, [{ id: "bus", version: 1, size: "small", pinned: false }]);
  assert.equal(store.canUndo, false);
});

test("a version is never overwritten, even after undo", () => {
  const { store } = newStore();
  store.show("bus", store.addVersion(tile("bus")), "small");
  store.checkpoint();
  store.show("bus", store.addVersion(tile("bus", "<p>2</p>")), "small");
  store.undo();
  assert.equal(store.addVersion(tile("bus", "<p>3</p>")), 3);
  assert.equal(store.read("bus", 2).html, "<p>2</p>");
});

test("each city keeps its own board, and everything survives a restart", () => {
  const { folder, store } = newStore();
  store.show("tube", store.addVersion(tile("tube")), "small");
  store.setPreferences(["No football"]);
  store.setHome(delhi);
  // Delhi has no live transport source, so it has no departures tile.
  assert.deepEqual(store.placements.map(({ id }) => id), STARTING_IDS.filter((id) => id !== "departures"));

  const reopened = new TileStore(folder);
  assert.equal(reopened.home?.city, "New Delhi");
  assert.deepEqual(reopened.preferences, ["No football"]);
  reopened.setHome(london);
  assert.equal(reopened.placements[0]?.id, "tube");
});

test("the name is the same in every city, survives undo and a restart, and can be forgotten", () => {
  const { folder, store } = newStore();
  store.checkpoint();
  store.setName(" Sam ");
  store.undo();
  store.setHome(delhi);
  assert.equal(new TileStore(folder).name, "Sam");
  store.setName("");
  assert.equal(new TileStore(folder).name, undefined);
});

test("built-in tiles can be changed, removed and undone like any other", () => {
  const store = new TileStore(mkdtempSync(join(tmpdir(), "tiles-")));
  store.setHome(london);
  store.checkpoint();
  store.show("clock", store.addVersion(tile("clock", "<p>12h</p>")), "small");
  assert.equal(store.read("clock", 1).html, "<p>12h</p>");
  store.remove("departures");
  store.undo();
  assert.deepEqual(store.placements.map(({ id }) => id), STARTING_IDS);
  assert.match(store.read("clock", 0).html, /dash\.onData/);
});

test("an arrangement is kept for each number of columns, and undo brings back the last one", () => {
  const { store } = newStore();
  const order = () => store.placements.map(({ id }) => id).join(" ");
  for (const id of ["one", "two", "three"]) store.show(id, 1, "small");
  store.checkpoint();
  const places = { one: { x: 1, y: 1 }, two: { x: 0, y: 0 }, three: { x: 0, y: 1 } };
  store.arrange(2, places);
  store.arrange(1, { two: { x: 0, y: 0 } });
  assert.deepEqual(store.places[2], places);
  assert.equal(order(), "two three one");
  store.undo();
  assert.deepEqual(store.places, {});
  assert.equal(order(), "one two three");
});

test("undo brings back the design too, and each city has its own", () => {
  const { store } = newStore();
  const palette = { background: ["#000000"], panel: "#000000", ink: "#ffffff", accents: ["#ff0000"] };
  store.checkpoint();
  store.setDesign({ name: "Neon", titleFont: "mono", pattern: "grid", panels: "solid", radius: 0, day: palette, night: palette });
  store.setHome(delhi);
  assert.equal(Boolean(store.design), false);
  store.setHome(london);
  assert.equal(store.design?.name, "Neon");
  store.undo();
  assert.equal(store.design, undefined);
});

test("a checkpoint with no change after it is dropped", () => {
  const { store } = newStore();
  store.checkpoint();
  store.dropUnusedCheckpoint();
  assert.equal(store.canUndo, false);
});

test("tile ids can't leave the data folder", () => {
  const { store } = newStore();
  assert.throws(() => store.read("../../etc", 1));
  assert.throws(() => store.addVersion(tile("../x")));
});

test("what the agent did is kept for each city, and undo leaves it alone", () => {
  const { folder, store } = newStore();
  store.checkpoint();
  for (let i = 1; i <= 51; i++) store.addRun({ at: "2026-12-28T12:00:00Z", request: `Request ${i}`, steps: [], reply: "Done" });
  store.undo();
  assert.equal(store.runs.length, 50);
  assert.equal(new TileStore(folder).runs.at(-1)?.request, "Request 51");
  store.setHome(delhi);
  assert.deepEqual(store.runs, []);
});

test("cities stay in the list with their own tiles, until removed", () => {
  const { folder, store } = newStore();
  store.show("bus", store.addVersion(tile("bus")), "small");
  store.setHome(delhi);
  assert.deepEqual(store.homes, [london, delhi]);
  store.forgetHome("Delhi"); // the one shown stays
  store.setHome({ ...london, label: "Baker Street, London" }); // another address in the same city
  assert.deepEqual(store.homes.map(({ label }) => label), ["Baker Street, London", "Delhi"]);
  assert.equal(store.placements[0]?.id, "bus");
  store.forgetHome("Delhi");
  assert.equal(new TileStore(folder).homes.length, 1);
});

test("the list appears once, and not after the person removed it", () => {
  const { store } = newStore();
  store.showList();
  store.showList();
  assert.deepEqual(store.placements.map(({ id }) => id), ["list"]);
  store.remove("list");
  store.setPreferences([hides("Reminders and to-dos")]);
  store.showList();
  assert.deepEqual(store.placements, []);
});
