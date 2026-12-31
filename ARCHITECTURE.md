# Architecture

How Life Happens works today, and where to find each part. [PLAN.md](PLAN.md) has the reasons behind the choices, and [README.md](README.md) says how to run it.

## The idea in one minute

- **A tile is data plus drawing code.** It names one source, such as a transport API, and has a small piece of HTML that draws what the source returns.
- **The agent writes tiles; it doesn't run them.** Once a tile is saved, it refreshes without the AI model. The model is only used when a city is first built or when you ask for something.
- **Nobody trusts the tile code.** It's written by a model that reads web pages, so it runs in a sealed frame that can't reach the internet, the page or your data.
- **It's one Node process and plain files.** There is no database, framework or build step.

## 1. The whole system

```mermaid
flowchart TB
  subgraph browser["Your browser"]
    tiles["Tiles<br/>one sealed frame each"]
    page["Page<br/>public/app.js"]
    tiles <-->|"messages"| page
  end

  subgraph sprite["Fly Sprite"]
    server["Web server<br/>src/server.ts"]
    agent["Agent (Pi)<br/>src/agent.ts"]
    files[("Files<br/>data/")]
    mock["Mock calendar<br/>separate service"]
    server -->|"starts, steers, stops"| agent
    server <--> files
    agent -->|"saves tiles"| files
    server --> mock
  end

  claude["Claude<br/>through a Sprites connector,<br/>which adds the API key"]
  web["Public sources<br/>weather, transport, events, photos"]

  page <-->|"HTTP"| server
  agent ---> claude
  agent ---> web
  server --> web
```

- The app has no login of its own. A Sprite's address is private by default: Fly asks for a sign-in before anything reaches the server. The demo's address is public, so its visitors share one dashboard, with invented calendar events.
- The server and the agent are the same process. The agent is Pi's library, running with only our own tools.
- The API key stays with the connector. It's never on the Sprite.
- The mock calendar answers like Google's Calendar server, with invented events. A real one would replace it by changing `CALENDAR_MCP_URL`.
- The page asks the server for the board every 0.5 seconds while the agent works, and every 60 seconds otherwise.

## 2. The code

Arrows mean "uses". Only the main ones are drawn.

```mermaid
flowchart TB
  subgraph front["Page: public/"]
    app["app.js<br/>the page and its buttons"]
    frames["frames.js<br/>runs and tests tiles"]
    grid["grid.js, layout.js, drag.js<br/>move and resize"]
    reveal["reveal.js<br/>shows off new tiles"]
    voice["voice.js, listen.js<br/>speak and listen"]
    alerts["alerts.js<br/>reminders that are due"]
    app --> frames & grid & reveal & voice & alerts
  end

  subgraph back["Server: src/"]
    server["server.ts<br/>web addresses"]
    agent["agent.ts, prompt.ts<br/>the agent and its tools"]
    trial["trial.ts<br/>asks the page to test a tile"]
    store["tiles.ts<br/>saves cities and tiles"]
    list["list.ts<br/>reminders, to-dos, notes"]
    builtin["built-in.ts<br/>the starting tiles"]
    frame["frame.ts<br/>the sealed frame"]
    design["design.ts<br/>colours and fonts"]
    feeds["feeds.ts<br/>data for tiles, cached"]
    pictures["pictures.ts<br/>Wikipedia photos"]
    city["city.ts, calendar.ts<br/>data for your address"]
    fetcher["fetcher.ts<br/>safe downloads"]
    summary["summary.ts, speech.ts<br/>the day, read aloud"]
    spriteenv["sprite.ts<br/>connectors, staying awake"]

    server --> agent & trial & store & frame & design & feeds & pictures & summary
    summary --> feeds & spriteenv
    agent --> trial & store & design & feeds & pictures & spriteenv
    store --> builtin
    agent --> list
    server --> list
    feeds --> city & fetcher
    pictures --> fetcher
  end

  app -->|"/api/..."| server
  frames -->|"/frame, /api/tile-data"| server
```

`public/bridge.js` and `public/tile.css` are different: `frame.ts` puts them inside every tile. The bridge is the tile's only link to the page.

| To change | Look in |
|---|---|
| What the agent is told | `src/prompt.ts` |
| What the agent can do | `#createTools` in `src/agent.ts` |
| A starting tile | `src/built-in/*.html`, listed in `src/built-in.ts` |
| Live transport for another city | `hasDepartures` and `getDepartures` in `src/city.ts` |
| What counts as a broken tile | `findProblem` in `public/frames.js` |
| Which addresses may be downloaded | `src/fetcher.ts` |

## 3. Adding a city

```mermaid
sequenceDiagram
  actor You
  participant Page
  participant Server
  participant Agent
  participant Claude
  participant Web as Public sources

  You->>Page: Choose an address
  Page->>Server: Save it
  Server->>Web: Which time zone?
  Server->>Agent: Build the first tiles
  Server-->>Page: Done
  Page->>Server: What's on the board?
  Server-->>Page: The built-in tiles
  Note over You,Server: You can use the dashboard while the agent works

  Agent->>Claude: City, weather, air, stops, preferences
  Claude->>Agent: set_design, try_source for several sources
  Agent->>Web: Fetch them
  Agent-->>Claude: Shortened samples

  loop Up to 5 tiles
    Claude->>Agent: save_tile with the HTML
    Agent->>Web: Does the source work?
    Agent->>Server: Tile to test
    Page->>Server: What's new?
    Server-->>Page: Test this tile
    Page->>Page: Draw it out of sight
    Page->>Server: It works, or what's wrong
    Server-->>Agent: Result
    alt It works
      Agent->>Server: Put it on the board
      Page-->>You: New tile flies into place
    else It's broken
      Agent-->>Claude: The reason, to fix it
    end
  end

  Claude->>Agent: A short summary
  Page-->>You: Show the summary
```

"Server" and "Agent" run in the same process, so those arrows are ordinary function calls.

**Asking for a change** follows the same path, except that the agent may then also touch pinned and built-in tiles and your preferences. If it's already working, your request joins the work in progress.

**Limits:** two failed tries per tile, 10 minutes per run, and Stop at any time. Finished tiles are kept.

## 4. How a tile gets its data

This happens on every refresh, with no AI involved.

```mermaid
sequenceDiagram
  participant Tile as Tile (sealed)
  participant Page
  participant Server
  participant Source

  Tile->>Page: Ready
  Page->>Server: Data for tile "tube-status", version 1
  Server->>Server: Read the source's address from the saved tile
  alt Cached data is recent enough
    Server-->>Page: Cached data
  else
    Server->>Source: Fetch it
    Source-->>Server: Data
    Server-->>Page: Data and time
  end
  Page->>Tile: Data
  Tile->>Tile: Draw
  Tile->>Page: Drawn, or what went wrong
```

The page names a tile, never an address. The server only fetches what's in the saved tile.

A source is one of two kinds:

- **A public web address**, with `{lat}`, `{lon}` and `{today}` filled in by the server.
- **A `home:` source**, such as `home:weather` or `home:calendar`, answered by our own code.

If a source stops answering, the last good data is shown and marked as old.

### Reminders

Reminders, to-dos and notes are one kind of item: a text, and a time if it's a reminder. The agent only saves it, with its `update_list` tool. After that no AI is involved: the server sends the list with the board, and the page sets a timer for the next one and shows the alert itself, because a sealed tile couldn't. An alert is only finished when the person answers it, so one that was missed appears when the page is next opened.

The list's tile is the only kind that can change something: it can tick items off, and only when it was just clicked.

## 5. A tile's life

```mermaid
stateDiagram-v2
  state "Saved as a new version" as Saved
  state "Tested in the page" as Tested
  state "On the board" as Shown
  state "Off the board" as Hidden
  state "Never shown" as Broken

  [*] --> Saved: agent writes it
  Saved --> Tested
  Tested --> Shown: works
  Tested --> Broken: broken
  Shown --> Hidden: removed or replaced
  Hidden --> Shown: undo
```

Tile files never change after they're written. The board only lists which version of each tile to show, so undo swaps in an earlier list. Broken versions are never listed, so undo can't bring them back.

If no page is open, nothing can draw the tile. It then goes on the board after 15 seconds with only its source checked.

## 6. What is saved

```mermaid
flowchart LR
  state["data/state.json"] --> shared["For all cities<br/>current city, preferences"]
  state --> board["One board per city<br/>address, design, positions,<br/>last 20 undo steps, last 50 agent runs"]
  board --> list["Tiles on the board<br/>version, size, pin, photo"]
  list -.->|"points to"| tile["data/tiles/city/tile/version.json<br/>title, reason, source, HTML"]
```

Positions are kept for each number of columns, so arranging tiles on a laptop doesn't spoil a wide screen.

- Reminders, to-dos and notes are in `data/list.json`. It's one list for all cities, and undo leaves it alone.
- Switching city only changes which board is current, so it's instant.
- Removing a city clears its address and keeps its board. Adding the city again brings its tiles back.
- Built-in tiles are version 0 and live in the code, not in `data/`.
- Fetched data is only kept in memory.

## 7. What keeps it safe

The agent reads web pages, and any of them could contain instructions meant to trick it. So the design assumes the agent and its tiles might misbehave, and limits what they can reach. A crossed arrow is something that's blocked, and by what.

```mermaid
flowchart LR
  pages["Web pages<br/>and data"] -->|"may contain tricks"| agent["Agent"]
  agent -->|"writes"| code["Tile code"]

  agent --x|"no shell or file tools"| machine["The Sprite"]
  agent --x|"downloads are checked"| connectors["Connectors"]
  agent --x|"gets an invented example"| calendar["Your calendar"]
  code --x|"sealed frame"| page["The page around it"]
  code --x|"no internet"| internet["The internet"]
```

| Risk | What stops it |
|---|---|
| The agent runs commands or reads files | It has no shell or file tools |
| A tile's source points at a connector, which would act as you | `fetcher.ts` refuses private addresses and Fly's own domains, on redirects too |
| Your calendar reaches the AI model | The agent gets an invented event, and isn't told what a calendar tile shows |
| A tile sends your calendar out | Frames have no internet. Calendar tiles can't load photos, and can only open links that were in the calendar data, or the calendar itself |
| Another website sends requests as you | Changes must be sent as JSON, which browsers don't let other sites do without permission |
| A stranger opens your dashboard | Only the Sprite's private address. The public demo doesn't have this protection, so it must never use a real calendar |
| The agent undoes your choices | Unless you ask, its tools refuse to change pinned or built-in tiles, your preferences or an existing design |

**What does leave the Sprite:** "Hear your day" sends its text to Deepgram, including the titles and times of today's events, but only when you press it. The prompt gives the model your city, a location rounded to about 1 km, nearby stop names, your preferences, your reminders and to-dos, and the tiles' details. Your name is in the request where you give it, and isn't sent again. Weather, transport and other sources get coordinates accurate to about 10 metres or better, because they need them to answer. Address search sends what you type to Photon.
