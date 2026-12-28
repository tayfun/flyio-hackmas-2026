import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { getTodaysEvents } from "../src/calendar.ts";

const events = [
  { summary: "Dentist", htmlLink: "https://calendar.google.com/event?eid=1", location: "Soho", start: { dateTime: "2026-12-28T10:00:00Z" }, end: { dateTime: "2026-12-28T11:00:00Z" } },
  { summary: "Gone", status: "cancelled", start: { date: "2026-12-28" }, end: { date: "2026-12-29" } },
  { summary: "Holiday", start: { date: "2026-12-28" }, end: { date: "2026-12-29" } },
];

for (const style of ["json", "event stream"]) {
  test(`reads events from a ${style} reply without sending a credential`, async (t) => {
    let authorization: string | undefined = "unset";
    let call: any;
    const server = createServer(async (request, response) => {
      authorization = request.headers.authorization;
      call = JSON.parse((await request.toArray()).join(""));
      const reply = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ events }) }] } });
      response.end(style === "json" ? reply : `event: message\ndata: ${reply}\n\n`);
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    t.after(() => server.close());

    const found = await getTodaysEvents(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, "Europe/London");
    assert.deepEqual(found.map(({ title, url, allDay }) => [title, url, allDay]), [
      ["Dentist", "https://calendar.google.com/event?eid=1", false],
      ["Holiday", "", true],
    ]);
    assert.equal(authorization, undefined);
    assert.equal(call.params.name, "list_events");
    assert.equal(call.params.arguments.timeZone, "Europe/London");
  });
}
