import assert from "node:assert/strict";
import { test } from "node:test";
import { checkUrl, fetchPublic, isPublicAddress } from "../src/fetcher.ts";

test("refuses URLs that could reach the Sprite, a gateway or the local network", () => {
  for (const url of [
    "http://example.com/",
    "https://localhost/",
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://[::1]/",
    "https://sprite.internal/v1/gateway/list",
    "https://sprite.internal./v1/gateway/list",
    "https://api.sprites.dev/v1/gateway",
    "https://API.SPRITES.DEV/v1/gateway",
    "https://example.com:8080/",
    "https://user:pass@example.com/",
    "file:///etc/passwd",
  ]) {
    assert.throws(() => checkUrl(url), Error, url);
  }
  assert.equal(checkUrl("https://api.tfl.gov.uk/Line").host, "api.tfl.gov.uk");
});

test("knows private addresses", () => {
  for (const address of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "::1"]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress("8.8.8.8"), true);
});

test("refuses a public name that points at a private address", async () => {
  await assert.rejects(fetchPublic("https://127.0.0.1.nip.io/"), /not a public address/);
});
