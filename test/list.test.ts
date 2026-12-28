import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fromLocalTime, ListStore } from "../src/list.ts";

test("keeps items in a useful order, also after a restart", () => {
  const folder = mkdtempSync(join(tmpdir(), "list-"));
  const store = new ListStore(folder);
  const milk = store.add("Milk");
  store.add("Later", "2026-12-30T10:00:00.000Z");
  store.add("Sooner", "2026-12-29T10:00:00.000Z");
  const post = store.add("Post");
  store.setDone(milk.id, true);
  const order = () => new ListStore(folder).items.map(({ text }) => text);
  assert.deepEqual(order(), ["Sooner", "Later", "Post", "Milk"]);
  store.remove(post.id);
  store.setDone(milk.id, false);
  assert.deepEqual(order(), ["Sooner", "Later", "Milk"]);
  assert.throws(() => store.remove("99"), /no item 99/);
});

test("a new time makes a dismissed reminder go off again", () => {
  const store = new ListStore(mkdtempSync(join(tmpdir(), "list-")));
  const { id } = store.add("Call", "2026-12-29T10:00:00.000Z");
  store.dismiss(id);
  assert.ok(store.items[0]!.dismissed);
  store.change(id, { text: "Call Mum" });
  assert.ok(store.items[0]!.dismissed);
  store.change(id, { due: "2026-12-29T11:00:00.000Z" });
  assert.equal(store.items[0]!.dismissed, undefined);
  store.change(id, { due: null });
  assert.equal(store.items[0]!.due, undefined);
});

test("reads clock times in the city, also around clock changes", () => {
  assert.equal(fromLocalTime("2026-12-28 18:00", "Europe/London"), "2026-12-28T18:00:00.000Z");
  assert.equal(fromLocalTime("2026-07-01 18:00", "Europe/London"), "2026-07-01T17:00:00.000Z");
  assert.equal(fromLocalTime("2026-12-28 18:00", "Asia/Kolkata"), "2026-12-28T12:30:00.000Z");
  assert.equal(fromLocalTime("2026-03-29 02:30", "Europe/London"), "2026-03-29T01:30:00.000Z");
  assert.throws(() => fromLocalTime("tomorrow", "Europe/London"), /isn't a time/);
});
