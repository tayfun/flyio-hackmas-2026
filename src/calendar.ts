// Today's events, read from Google's Calendar MCP server through the Sprites connector.
// Events are private: they go to the page, and to Deepgram when the person asks to hear their day.
// Never to the AI model.

export type CalendarEvent = { title: string; url: string; location: string; start: string; end: string; allDay: boolean };

export async function getTodaysEvents(mcpUrl: string, timezone: string): Promise<CalendarEvent[]> {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  const response = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "list_events",
        arguments: {
          startTime: `${today}T00:00:00`,
          endTime: `${today}T23:59:59`,
          timeZone: timezone,
          orderBy: "startTime",
        },
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Google Calendar answered ${response.status}`);

  const { result, error } = parseReply(await response.text());
  if (error) throw new Error(`Google Calendar: ${error.message}`);
  if (result.isError) throw new Error(`Google Calendar: ${result.content?.[0]?.text}`);
  const { events = [] } = result.structuredContent ?? JSON.parse(result.content[0].text);

  return events
    .filter((event: any) => event.status !== "cancelled")
    .map((event: any) => ({
      title: event.summary ?? "Busy",
      url: event.htmlLink ?? "",
      location: event.location ?? "",
      start: event.start.dateTime ?? event.start.date,
      end: event.end.dateTime ?? event.end.date,
      allDay: !event.start.dateTime,
    }));
}

/** MCP servers may answer with plain JSON or with a one-message event stream. */
function parseReply(text: string): any {
  const line = text.split("\n").find((candidate) => candidate.startsWith("data:"));
  return JSON.parse(line ? line.slice("data:".length) : text);
}
