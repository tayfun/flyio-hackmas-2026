# Life Happens: plan

Enter an address and a personal agent builds a dashboard for that city: time, weather, your calendar, the next bus or train nearby, and whatever else matters there. London might get Tube disruption, Delhi air quality, Zermatt snow depth.

You can change anything by asking. The agent writes new tiles while you watch.

**Status, 28 Dec 2026:** the app works locally for London and Delhi. It also runs on the Sprite `life-dashboard`, with a mock calendar and Claude Opus 5.6 (low effort) through the Anthropic connector, and the agent builds London tiles there. Facts are marked **[tested]**, **[docs]** (read, not tried) or **[open]**.

## 1. Hackathon constraints

| Rule | How we meet it |
|---|---|
| Runs on a Fly Sprite | The web app and the agent both live on one Sprite |
| Uses at least one Sprites connector | Anthropic, for the model. Google Workspace too, if it becomes available |
| Built 26 Dec to 1 Jan | All code is written in this window |
| Code link, public demo post tagging @flydotio, 1–2 sentence description | Last milestone |

The deadline is "before midnight PST on Friday, January 1", which can be read two ways. **Submit on Thu 31 Dec.** One entry per person. Source: [rules](https://fly.io/hackmas).

## 2. Decisions

| Decision | Reason |
|---|---|
| Web app, not desktop | Opens anywhere, and a Sprite gives it a URL |
| Pi core (`@earendil-works/pi-coding-agent`) as the builder | Embeds in our Node server; we supply the tools |
| Don't run Pi Roam; adapt its HTML widget design | Roam is an alpha, needs Node 26.15+, and its widgets are tied to its own storage and permissions |
| Mock calendar that answers like Google's | Our Fly organisation can't add Google Workspace yet. Swapping it in is one setting. The demo must say the events are invented |
| London first, any city by design | London data is tested; other cities prove the idea |
| Data decides what matters, not country rules | "India means pollution" is a stereotype; a reading of 223 is a fact |
| Simplest thing that works: one process, plain files, no framework | Less to break, easier to maintain |
| **Pi gets no shell and no file access** | See section 5. This is the main safety decision |

## 3. How it works

```
Browser                        Sprite (Node server)                 Outside
┌───────────────────┐   HTTP   ┌──────────────────────────┐
│ Page              │◄────────►│ Core: layout, prefs,     │──► weather, air, transport
│                   │          │ versions, data fetcher   │──► Google Calendar (connector)
│  ┌─────────────┐  │  frame   │                          │
│  │ every tile  │◄─┼──────────│ Tile store               │
│  │ (sealed)    │  │  errors  │        ▲                 │
│  └─────────────┘──┼─────────►│ Pi session, own tools    │──► Anthropic (connector)
└───────────────────┘          └──────────────────────────┘──► web search (connector)
```

### Built-in tiles (our code, shown within seconds)
Time, weather, air quality, calendar and nearest departures. They work even if the agent fails. Departures is left out where we have no live transport source, which is everywhere but London so far.

They are ordinary tiles, saved as version 0 in `src/built-in/`, so removing, resizing, undoing and asking work on them too. Their data comes from `home:` sources such as `home:departures`, which any tile may use. The agent sees an invented example instead of the real calendar. It leaves built-in tiles alone unless the person asks.

### Agent tiles (written by Pi, arriving one by one)
1. **Scout.** Read the city's live numbers, then search for data sources and local events.
2. **Rank.** Choose up to 5 tiles. Each has a size and a one-line reason the user can read, such as "Hour-by-hour pollution levels help with timing outdoor plans". It must stay true as the data refreshes.
3. **Build.** Declare a data source and write one HTML file.
4. **Test.** The server fetches the data, then the tile runs in the open page.
5. **Repair.** Failures go back to Pi, at most 2 tries. A tile that still fails is dropped and never shown.

### Customising
- Ask in plain words: "bigger buses", "add gigs this weekend", "never show football".
- Remove, move, resize and pin work without the agent.
- **User choices always beat agent choices**, and are saved as preferences the agent reads.
- Every tile version is kept, so undo is instant.

### Design
The agent picks a design as data: colours for day and night, title font, pattern, panels, corners. `src/design.ts` turns it into CSS variables and shifts any colour that would be hard to read, so a design never has to be rejected. It's saved per city in `state.json` and undo covers it. The person's taste is saved as a preference, which new cities follow. Unasked, the agent only designs a board that has no design yet.

Preferences and designs stay in that one file. A vector database (Pinecone) or file service (Box) would add a network call to look up a short list we always read in full.

### Photos
- **City and tile titles:** the agent names a Wikipedia article, such as "Thames Barrier", and `src/pictures.ts` finds its main photo. Only freely licensed ones, with a link to the photographer. No key, works for any city, and a missing photo never holds up a tile.
- **Inside a tile:** events and news often come with photos. The frame has no internet, so the tile writes `<img data-src="...">` and the page fetches it through `/tile-image`. The server only passes on addresses that are in the tile's data, so a tile can't put something private in an address. Private tiles get none.

### Speed
Built-in tiles show at once, before the agent starts. Nearly all other time is the model writing, so the prompt asks for few rounds and short code. On 28 Dec, a fresh London build showed the page in 0.4 s, the first new tile at 26 s and finished at 57 s.

### Tile format
Each version is one JSON file that never changes, so undo only switches version numbers.
```jsonc
{
  "id": "tube-status",
  "title": "Tube status",
  "reason": "Holiday closures affect lines near you until 29 December",
  "freshness": "live",                // live | scheduled | daily
  "sourceUrl": "https://api.tfl.gov.uk/Line/Mode/tube/Status",
  "sourceName": "Transport for London",
  "sourcePage": "https://tfl.gov.uk/tube-dlr-overground/status/", // where a person can check it
  "refreshSeconds": 300,
  "html": "…"
}
```
Size, pin, order and places belong to the dashboard, in `state.json`, with the user's preferences. Places are kept for each number of columns, so arranging tiles on a laptop doesn't spoil a wide screen. The tile gets its data through one small bridge, `dash.onData(fn)`, which also reports errors.

### Testing a tile
The page finds the new tile when it polls, says it has started, draws it out of sight at full size, and reports errors, blank output, bad values or content that doesn't fit. No answer within 15 seconds means the tile froze. If no page is open, only the data is checked.

**Honesty rule:** every tile shows its source and last update time. Transport says "live" or "scheduled", never a guess. Stale data is marked as stale.

**Links:** the source line opens `sourcePage`, and items in a tile link to their own pages. Links are not visited before a tile is shown, because speed matters more. Sealed frames can't open pages, so the frame asks the page to, which it does only for https and only for the tile just clicked. A calendar tile may only open addresses that came with the calendar data, so a link can't carry events out.

## 4. What we learned about Pi core

Tested locally with Pi **1.12.0**, the version we pin.

### Tested
- **A gateway works as the model address.** `modelRuntime.registerProvider("anthropic", { baseUrl: gateway })` keeps Pi's built-in models and sends calls to `{baseUrl}/v1/messages`. For OpenRouter, add `/v1` to the address.
- **Pi refuses to start without a key**, even when the gateway doesn't need one. A placeholder fixes it: `setRuntimeApiKey("anthropic", "sprites-gateway")`.
- **The placeholder goes out as a real key would.** Fly's docs say to send none, but the Anthropic, Moonshot and OpenRouter gateways all accept it.
- **Pi asks for the model's full output limit**, often 100,000 tokens or more, so we cap it at 32,000.
- **`noTools: "builtin"` plus `customTools` leaves only our tools active.** Read, write, edit and bash are gone.
- **The repair loop comes free.** When a tool throws, Pi sends the message to the model as a failed result and carries on. "Tile test failed: …" is all we need.
- **A model that stops answering is only noticed by our own time limit** (10 minutes a run), so the page always shows a Stop button.
- **Discovery can be switched off** with `DefaultResourceLoader`'s `noExtensions`, `noSkills`, `noPromptTemplates`, `noThemes` and `noContextFiles`, plus our own `systemPrompt`. The session ran with all of these set; still check the final prompt for stray local content.

### From the docs
- `session.subscribe()` streams tool starts and ends. The server keeps the latest one as the "agent is building…" status.
- Use `agent_settled` to know Pi has finished. `agent_end` can be followed by retries or queued work.
- Calling `prompt()` during a run is rejected unless you choose: `steer()` enters after the current turn, `followUp()` after the run. User requests during a build should use `steer()`.
- `abort()` stops a run and waits for idle. `dispose()` cleans up. We need our own time and turn limits.
- Sessions persist as JSONL by default, so "why did you add this?" can be answered later.
- MCP support exists but isn't loaded in SDK sessions. We don't want it: our server calls the calendar itself.
- Pi has no sandbox. Tools run with the process's permissions.
- Needs Node 22.19+. MIT licence.

### Session setup (the shape that passed the test)
```ts
const modelRuntime = await ModelRuntime.create({ authPath, modelsPath });
modelRuntime.registerProvider("anthropic", { baseUrl: gateway });
await modelRuntime.setRuntimeApiKey("anthropic", "sprites-gateway"); // placeholder, not a secret

const { session } = await createAgentSession({
  modelRuntime, model, resourceLoader, settingsManager, sessionManager,
  noTools: "builtin",
  customTools: [trySource, readTile, saveTile, updateDashboard, searchWeb],
});
```

### Pi's tools
| Tool | Does |
|---|---|
| `search_web` | Searches through a connector. Only offered when Exa is connected |
| `try_source` | Fetches a candidate URL through the safe fetcher and returns a sample |
| `read_tile` | Returns a tile's HTML, so part of it can be changed |
| `save_tile` | Stores a version, tests it, throws if it fails |
| `update_list` | Adds, changes, ticks off or removes reminders, to-dos and notes |
| `set_design` | Restyles the whole dashboard. Not offered if a design is already chosen and the person didn't ask |
| `update_dashboard` | Orders, resizes, removes or restores tiles, and saves preferences the user stated |

The city's live numbers go straight into the prompt, so they need no tool.

## 5. Safety

**The main risk:** connector gateways need no key, so *any program on the Sprite could read the calendar*. Pi also reads untrusted web pages, which could try to trick it. A shell would connect those two. So:

- **No shell, no file tools.** Agent-written code never runs on the server, only in the browser, inside a sealed frame.
- **Safe fetcher.** HTTPS and GET only; blocks private addresses, `*.sprites.dev`, `*.sprites.app`, `*.internal` and the gateway host; rechecks after redirects; caps size and time.
- **Sealed frames with no internet.** We start from Roam's frame rules but tighten them: Roam allows any `https:` connection, ours blocks every connection and allows only `data:` images. The page's own `frame-src 'self'` stops a tile navigating elsewhere with data. [tested] A hostile tile failed at all of these: fetching the internet or our server, images, scripts, WebSockets, storage, reading or moving the page, opening windows. An endless loop didn't slow the page.
- **Calendar stays in our code.** Agent tiles, Pi's prompts and search queries never contain events.
- **Read-only calendar use.** The server calls only `list_events`. Google offers a read-only scope (`calendar.events.readonly`); whether the connector lets us choose it is [open]. The connector's own policy can also limit which requests are allowed, so restrict it there too.
- **The home address stays private.** Services get coordinates, search gets only the city name.
- **The Sprite URL stays private.** A public demo, if we want one, is a separate Sprite with no calendar connector.

A Sprite network policy is a useful extra layer, but can't be the main one: an "any city" agent needs unknown sites.

## 6. What we learned about Sprites

- **Finding a connector:** `sprite-env connectors find <name>` returns its state and `connector.gateway_base_url`. `connector.usage_snippet` shows the request path. A connector with no access policy denies every Sprite.
- **Background work doesn't keep a Sprite awake.** It sleeps after 30 idle seconds, even mid-build. Take a lease first with `sprite-env keep-awake --for 15m`, and end it with `--release` when the work is done, or the Sprite stays awake (and billed) for the rest of it.
- **An open connection does keep it awake**, and costs money. So the page uses plain polling, with no streaming: every 1.5 seconds during a build, otherwise once a minute, and not at all when the tab is hidden.
- **Register the server as a service** so it restarts and wakes on request: `sprite-env service register http --port 8080 --restart always -- …`.
- **Restoring a checkpoint rolls back everything**, including preferences, and restarts the Sprite. Use our own tile versions for undo, and checkpoints only before risky deploys.
- **Automations** can wake it on a schedule: a morning refresh before you get up.
- **Free plan:** up to 3 Sprites. $1 of credit to start, then $5 of usage a month once a card is added.

- **Google Workspace isn't offered to every organisation yet.** On 28 Dec it was missing from the 136 connectors ours can add. Fly says availability varies during rollout. This is the biggest risk to the calendar.

[tested] so far: a private Sprite, the `http` service, and connector lookup. The rest is [docs].

## 7. Data sources

| Need | Source | State |
|---|---|---|
| Weather, snow | Open-Meteo | [tested] London, Zermatt |
| Air quality | Open-Meteo Air Quality | [tested] US AQI: London 25, Venice 151, Delhi 223 |
| London stops, live buses, line status, roads | TfL, no key (50 requests a minute; 500 with a free key) | [tested] |
| London Tube arrivals | TfL | [tested] In the daytime. Nearly empty at 01:00, when the Tube is mostly shut |
| National Rail | Rail Data Marketplace (free account) | [open] TfL arrivals returned none |
| Transport elsewhere | Transitous | [open] Needs a contact address in requests, open-source and non-commercial use, and credit |
| Calendar | `mock/calendar.ts`, standing in for Google Calendar MCP `list_events` | [tested] mock, [open] real one |
| Events | Web search, plus Ticketmaster (free key) | [open] |
| Address to coordinates | Photon (OpenStreetMap data, fair use, no key). The user picks from up to 5 matches, because the first match can be wrong | [tested] |

## 8. Build order

Each step ends in something that works. If time runs out, stop after any step from 3 onwards and there is still an entry.

| # | Target | Step | Done when |
|---|---|---|---|
| 1 | Mon 28 | **Prove the risky parts on a Sprite** | Pi 1.12 calls the model through the connector, and the server lists real calendar events |
| 2 | Mon 28 | **Agent test** (done) | From a script, Pi builds a working tile for London and one for Delhi |
| 3 | Tue 29 | **Core dashboard** (local part done) | A London address shows the five core tiles at the Sprite's URL |
| 4 | Tue 29 | **Agent tiles in the page** (done locally) | Tiles appear live, with reasons; a broken one is repaired or dropped |
| 5 | Wed 30 | **Customise** (done locally) | Add, remove, resize and undo work and survive a restart |
| 6 | Wed 30 | **Second city and design** | Delhi and Zermatt look clearly different from London |
| 7 | Thu 31 | **Demo and submit** | Video, README, public repo, post, entry sent |

**Not built, add only if there is time:** National Rail, morning refresh, "leave by" times.
**Fallback if step 2 fails:** Pi picks and ranks from tiles we write ourselves. It still decides what matters, but not how it looks.

### Tests that matter
- The fetcher refuses private addresses, the gateway and redirects to them.
- A tile can't reach the internet or the page. The agent never receives the real calendar.
- A tile with bad data, a script error or an endless loop doesn't break the page.
- Preferences survive an agent rebuild.

### Code layout
One Node process, one direction of dependencies: `server` uses the modules below it, and they don't use each other unless noted.

```
src/
  server.ts      routes, and starting a build
  agent.ts       Pi session and its tools
  prompt.ts      what the agent is told
  built-in.ts    the tiles every dashboard starts with; their HTML is in built-in/
  design.ts      turns a design into readable CSS variables
  tiles.ts       tiles, versions, layout, preferences, undo
  trial.ts       waits for the page to test a new tile
  pictures.ts    finds photos on Wikipedia
  frame.ts       wraps a tile in its sealed frame
  feeds.ts       data for tiles: public URLs and home: sources, cached
  fetcher.ts     the only code that fetches agent-chosen URLs
  city.ts        address search, weather, air and nearby departures
  calendar.ts    today's events through the connector
  sprite.ts      finds connectors, keeps the Sprite awake
mock/
  calendar.ts    invented events, as its own process
public/
  index.html, app.js, style.css
  frames.js      draws tiles and runs trials
  drag.js        follows the mouse during a drag
  layout.js      where each tile goes: positions only, no page code
  grid.js        draws that, and handles moving and resizing by mouse
  tile.css, bridge.js   placed inside each agent tile
data/            plain files, not in git
  state.json
  tiles/<city>/<id>/<version>.json
```

### Stack
- Node 22.19+ runs the TypeScript directly, so there is no build step.
- Node's own HTTP server and plain browser JavaScript, no frameworks.
- Plain files, no database: one user, a few dozen tiles, and easy to inspect.
- Two runtime dependencies: Pi, pinned to an exact version, and `typebox`, which Pi uses to describe tools.
- Keep Roam's MIT notice with any code adapted from it.

Add something heavier only when one of these stops being enough.

## 9. What Tayfun needs to do

1. ~~Create a Fly.io account and Sprite.~~ Done: `life-dashboard`.
2. Create a Google account for the demo with invented events.
3. Set up the [Google Workspace connector](https://fly.io/sprites/ecosystem/) with that account, and grant the Sprite access. Only the account that created the Google client can connect, so judges can't link their own.
4. ~~Connect a model.~~ Done, with the Anthropic connector. Free INTELLECT-4 (OpenRouter) and Gemini Helium were both too busy to answer on 28 Dec.
5. Optional: a search connector (Exa or Parallel), and a Ticketmaster key.

Secrets go straight into the Fly dashboard, never into this repo or a chat.

## 10. Open questions

- Is there a public demo without a calendar, or only a video?
- What contact address may we send to Transitous?
- What is the product called?

## Sources
Pi: [SDK](https://docs.earendil.com/pi/latest/sdk), [custom providers](https://docs.earendil.com/pi/latest/custom-provider), [security](https://docs.earendil.com/pi/latest/security), [Roam widgets](https://github.com/earendil-works/pi/tree/main/apps/roam/plugins/html-widgets).
Sprites: [sleep and wake](https://docs.fly.io/sprites/concepts/lifecycle), [connectors](https://docs.fly.io/sprites/sprites-2/connectors), [network policies](https://docs.fly.io/sprites/sprites-2/egress-policies), [checkpoints](https://docs.fly.io/sprites/concepts/checkpoints), [automations](https://docs.fly.io/sprites/sprites-2/automations), [free plan](https://docs.fly.io/about/free-plan).
Google: [Calendar MCP tools](https://developers.google.com/workspace/guides/mcp-server-tools).
