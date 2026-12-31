# Life Happens

Enter an address, and a personal agent builds a live dashboard for that city: time, weather, air, your calendar, the next buses and trains nearby, and whatever else matters there today. Ask for changes in plain words.

Built for [Fly.io Hack-mas 2026](https://fly.io/hackmas). It runs on a [Fly Sprite](https://fly.io/sprites), and reaches Claude through the Anthropic Sprites connector, so no keys are stored on the machine. The calendar shows invented events for now (see below).

## How it works

- The agent is [Pi](https://github.com/earendil-works/pi) with only our own tools and no shell. It finds a public data source, writes a small HTML tile, and saves it.
- Every new tile is drawn out of sight in your open page first. If it breaks, overflows or shows bad values, the agent gets the reason and tries again.
- Tiles run in sealed frames with no internet access. The agent can restyle your calendar tile, but only ever sees an invented example of its data.
- Speak your request with the mic button, in browsers with speech recognition (Chrome, Edge, Safari). Your browser turns speech into text, and some send the audio to their maker for that. The request is sent after 2 seconds of silence, unless you click the mic or type first.
- Press "Hear your day" for a spoken summary of the weather, your calendar and the next departure, in a [Deepgram](https://deepgram.com) voice. Our own code writes it, so your calendar still never reaches the AI model. Deepgram does get the text, including event titles and times.
- Ask it to remember things: "remind me in 10 minutes", "add milk", "note that the gate code changed". They share one list, with a countdown to the next reminder. The page alerts you when one is due, or when you next open it. Unlike your calendar, Claude sees this list, because it has to change it.
- Say "call me Sam" and it greets you by name. Claude sees the name only in that request. After that it stays on your Sprite.
- Photos of the city and of each tile's subject, and tiles you can read at a glance.
- Fold the header with the arrow in its corner to leave more room for tiles. Each browser remembers its own choice.
- Click the city's name to add another city or go back to one. Each keeps its own tiles.
- Each city gets its own design. Ask for another look, such as "dark, neon, retro arcade", and it's remembered for the next city too.
- Everything can be checked: each tile links to its source, and listed items link to their own pages.
- Drag a tile where you want it. The others make way.
- Pull an edge or the corner to make a tile one or two columns wide, and one or two rows high.
- Every tile can be pinned, resized, removed or changed by asking, including the clock and the other built-in ones. Your choices win, and undo brings things back.

[ARCHITECTURE.md](ARCHITECTURE.md) explains how it all fits together, with diagrams. [PLAN.md](PLAN.md) has the reasons behind the design.

## Run it

Needs Node 22.19 or newer.

```bash
npm install
npm start
```

Then open http://localhost:8080.

| Setting | Meaning | Default |
|---|---|---|
| `MODEL` | Provider and model, as named by `pi --list-models` | `anthropic/claude-opus-5-6` |
| `CALENDAR_MCP_URL` | Address of Google's Calendar MCP server behind the connector | none, calendar off |
| `HOST`, `PORT` | Where to listen. **There is no login: anyone who can reach the app can see and change the dashboard, and use your Claude and Deepgram credits** | `127.0.0.1`, `8080` |
| `DATA_DIR` | Where tiles and preferences are saved | `data` |

On a Sprite, the Anthropic connector is used automatically, `deepgram` adds the spoken summary, and `exa` adds web search. Restart the app after connecting Deepgram. Elsewhere, the model uses the logins you already have in Pi.

## Put it on a Sprite

Create it once. The URL starts private: only signed-in admins of your Fly organisation can open it. Keep it that way for your own dashboard. Our demo's URL is public, set with `fly sprites config update life-dashboard --url-auth public`; use `--url-auth sprite` to make it private again.

```bash
fly sprites create life-dashboard --skip-console
```

Copy the committed code over. Run this again to update; saved tiles and preferences are kept.

```bash
git archive HEAD | fly sprites exec -s life-dashboard --stdin -- bash -lc 'mkdir -p ~/app && tar x -C ~/app && cd ~/app && npm ci --omit=dev'
```

Start it as a service. After an update, use `fly sprites services restart -s life-dashboard http` instead.

```bash
fly sprites services register life-dashboard http --port 8080 --cwd /home/sprite/app --env HOST=0.0.0.0 --env CALENDAR_MCP_URL=http://127.0.0.1:8090 -- npm start
```

```bash
npm test
npm run test:browser
npm run check
```

The browser tests need Chrome and the internet. If Chrome isn't called `google-chrome` on your computer, put its path in `CHROME`.

## Calendar

The app reads Google's Calendar MCP server. The Google Workspace connector isn't available to our Fly organisation yet, so a mock takes its place: it gives the same answers, with 4 or 5 invented events a day for the next 7 days.

```bash
npm run mock-calendar
```

Point the app at it with `CALENDAR_MCP_URL=http://127.0.0.1:8090`. On the Sprite it runs as its own service, which nothing outside can reach:

```bash
fly sprites services register life-dashboard mock-calendar --cwd /home/sprite/app -- npm run mock-calendar
```

To use the real calendar, first make sure the Sprite's URL is private, or anyone could see your events. Then set `CALENDAR_MCP_URL` to the connector's address and remove that service.

## Credits

Weather and air quality by [Open-Meteo](https://open-meteo.com) (CC BY 4.0). London transport powered by TfL Open Data. Address search by [Photon](https://photon.komoot.io), using OpenStreetMap data. The sealed tile design is adapted from [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam)'s HTML widgets (MIT).
