import assert from "node:assert/strict";
import { test } from "node:test";
import { TrialRoom } from "../src/trial.ts";

const candidate = { id: "bus", version: 1, size: "small" as const };

test("passes on what the page reports", async () => {
  const room = new TrialRoom();
  const result = room.try(candidate);
  room.report("wrong key", { problem: "ignored" });
  room.report(room.current!.key, { problem: "The tile is blank" });
  assert.deepEqual(await result, { problem: "The tile is blank" });
  assert.equal(room.current, undefined);
});

test("only a page that started can make a tile time out as frozen", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const room = new TrialRoom();

  const unseen = room.try(candidate);
  assert.ok(room.current);
  t.mock.timers.tick(60_000);
  assert.deepEqual(await unseen, {});

  const frozen = room.try(candidate);
  room.start(room.current!.key);
  t.mock.timers.tick(60_000);
  assert.match((await frozen).problem ?? "", /froze/);
});
