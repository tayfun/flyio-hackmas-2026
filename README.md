# Life Dashboard

Enter an address, and a personal agent builds a live dashboard for that city: time, weather, air, your calendar, the next buses and trains nearby, and whatever else matters there today. Ask for changes in plain words.

Built for [Fly.io Hack-mas 2026](https://fly.io/hackmas). It runs on a [Fly Sprite](https://fly.io/sprites), and reaches Claude and Google Calendar through Sprites connectors, so no keys are stored on the machine.

## How it works

- The agent is [Pi](https://github.com/earendil-works/pi) with four tools of our own and no shell. It finds a public data source, writes a small HTML tile, and saves it.
- Every new tile is drawn out of sight in your open page first. If it breaks, overflows or shows bad values, the agent gets the reason and tries again.
- Tiles run in sealed frames with no internet access. They never see your calendar, and neither does the agent.
- Your choices win: pin, resize, remove, undo, or just ask.

[PLAN.md](PLAN.md) has the design and the reasons behind it.

## Run it

Needs Node 22.19 or newer.

```bash
npm install
npm start
```

Then open http://localhost:8080.

| Setting | Meaning | Default |
|---|---|---|
| `MODEL` | Provider and model, as named by `pi --list-models` | `anthropic/claude-sonnet-5-6` |
| `CALENDAR_MCP_URL` | Address of Google's Calendar MCP server behind the connector | none, calendar off |
| `HOST`, `PORT` | Where to listen. **There is no login, so only listen publicly behind a private Sprite URL** | `127.0.0.1`, `8080` |
| `DATA_DIR` | Where tiles and preferences are saved | `data` |

On a Sprite, the `anthropic` connector is used automatically, and `exa` adds web search. Elsewhere, the model uses the logins you already have in Pi. To run it there as a service (not tried on a real Sprite yet):

```bash
sprite-env service register http --port 8080 --restart always -- env HOST=0.0.0.0 npm start
```

```bash
npm test
npm run check
```

## Credits

Weather and air quality by [Open-Meteo](https://open-meteo.com) (CC BY 4.0). London transport powered by TfL Open Data. Address search by [Photon](https://photon.komoot.io), using OpenStreetMap data. The sealed tile design is adapted from [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam)'s HTML widgets (MIT).
