// Runs Pi with only our own tools. It gets no shell and no files: it reads untrusted web
// pages, and anything running on the Sprite could otherwise reach the user's connectors.

import {
  createAgentSession,
  DefaultResourceLoader,
  defineTool,
  getAgentDir,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { BUILT_IN_IDS, LIST_TILE, startingTiles } from "./built-in.ts";
import type { Home } from "./city.ts";
import { type Design, lookOf, PANELS, PATTERNS, TITLE_FONTS } from "./design.ts";
import { type CityFacts, fillUrl, isPrivate, LIST_SOURCE, readCityFacts, readFeed, readForAgent } from "./feeds.ts";
import { checkUrl } from "./fetcher.ts";
import { fromLocalTime, list } from "./list.ts";
import { describeItems, describeSituation, SYSTEM_PROMPT } from "./prompt.ts";
import { chooseHeader, findPicture } from "./pictures.ts";
import { allowSleep, findGateway, keepAwake } from "./sprite.ts";
import { isTileId, type Run, SIZES, type TileStore } from "./tiles.ts";
import type { TrialRoom } from "./trial.ts";

const DEFAULT_MODEL = "anthropic/claude-opus-5-6";
const RUN_LIMIT_MINUTES = 10;
const MAX_TRIES_PER_TILE = 2;
// Plenty for a tile. Some models allow far more, which could use up an account's rate limit.
const MAX_OUTPUT_TOKENS = 32_000;
const SAMPLE_CHARACTERS = 6_000;
const THINKING = "Thinking and writing";
const STOPPED = "Stopped. The tiles finished so far are kept.";

const oneOf = <T extends string>(values: readonly T[]) => Type.Union(values.map((value) => Type.Literal(value)));

const PICTURE = "Title of an English Wikipedia article about a concrete thing or place, for its main photo";

type Session = Awaited<ReturnType<typeof createAgentSession>>["session"];
type Task = { home: Home; request: string; askedByUser: boolean };

export class Agent {
  readonly #store: TileStore;
  readonly #trials: TrialRoom;
  #session?: Session;
  #isStopped = false;
  #status = "";
  #reply = "";
  #run?: Run;
  /** "In 10 minutes" counts from here, not from when the model gets to it. */
  #askedAt = 0;

  constructor(store: TileStore, trials: TrialRoom) {
    this.#store = store;
    this.#trials = trials;
  }

  /** What the page shows about the agent. */
  get activity(): { busy: boolean; status: string; reply: string } {
    return { busy: this.#status !== "", status: this.#status, reply: this.#reply };
  }

  /** Hides the last answer. It stays in the history. */
  dismiss(): void {
    this.#reply = "";
  }

  /** Everything it did in this city, with what it's doing now at the end. */
  get runs(): Run[] {
    return [...this.#store.runs, ...(this.#run ? [this.#run] : [])];
  }

  #startStep(step: string): void {
    this.#status = step;
    if (this.#run && this.#run.steps.at(-1) !== step) this.#run.steps.push(step);
  }

  /** Adds a request to the work in progress. Returns false if there is none. */
  async steer(request: string): Promise<boolean> {
    if (!this.#session) return false;
    this.#askedAt = Date.now();
    await this.#session.steer(`The person asks: ${request}`);
    this.#run?.steps.push(`You added: “${request}”`);
    return true;
  }

  async stop(): Promise<void> {
    this.#isStopped = true; // also when it's only getting ready
    await this.#session?.abort();
  }

  /** Works on one task until done. Problems end up in the reply, where the user can see them. */
  async run(task: Task): Promise<void> {
    if (this.#status) throw new Error("The agent is already working");
    this.#status = THINKING;
    this.#reply = "";
    this.#isStopped = false;
    this.#askedAt = Date.now();
    const run: Run = {
      at: new Date().toISOString(),
      request: task.askedByUser ? task.request : "Build the first tiles",
      steps: [],
      reply: "",
    };
    this.#run = run;
    this.#store.checkpoint();
    let timer: NodeJS.Timeout | undefined;
    try {
      const [session, facts] = await Promise.all([
        this.#createSession(task),
        readCityFacts(task.home),
        keepAwake(RUN_LIMIT_MINUTES + 5),
      ]);
      this.#session = session;
      if (this.#isStopped) {
        this.#reply = STOPPED;
        return;
      }
      session.subscribe((event) => {
        if (event.type === "tool_execution_end") this.#status = THINKING;
      });
      timer = setTimeout(() => void session.abort(), RUN_LIMIT_MINUTES * 60_000);
      await session.prompt(`${this.#describe(task.home, facts)}\n\n${task.request}`);
      this.#reply = findError(session) ?? session.getLastAssistantText() ?? "";
    } catch (error) {
      console.error("Agent run failed:", error);
      this.#reply = `I couldn't finish: ${(error as Error).message.split("\n")[0]}`;
    } finally {
      clearTimeout(timer);
      this.#session?.dispose();
      this.#session = undefined;
      this.#store.dropUnusedCheckpoint();
      this.#store.addRun({ ...run, reply: this.#reply });
      this.#run = undefined;
      this.#status = "";
      await allowSleep();
    }
  }

  #describe(home: Home, facts: CityFacts): string {
    const tiles = this.#store.placements.map((placement) => {
      const { title, reason, sourceUrl } = this.#store.read(placement.id, placement.version);
      return { ...placement, title, reason, sourceUrl };
    });
    return describeSituation(home, facts, tiles, this.#store.design, this.#store.preferences, list.items);
  }

  async #createSession(task: Task): Promise<Session> {
    const [{ modelRuntime, model }, customTools] = await Promise.all([connectModel(), this.#createTools(task)]);
    const cwd = process.cwd();
    const agentDir = getAgentDir();
    // Models can be busy, so keep trying for about a minute.
    const settingsManager = SettingsManager.inMemory({ retry: { enabled: true, maxRetries: 5 } });
    // Nothing from this machine's own Pi setup should change how the agent behaves.
    const resourceLoader = new DefaultResourceLoader({
      cwd, agentDir, settingsManager,
      noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
      systemPrompt: SYSTEM_PROMPT,
    });
    await resourceLoader.reload();

    const { session } = await createAgentSession({
      cwd, agentDir, settingsManager, resourceLoader, modelRuntime, model,
      thinkingLevel: "low",
      noTools: "builtin",
      customTools,
      sessionManager: SessionManager.inMemory(cwd),
    });
    return session;
  }

  async #createTools({ home, askedByUser }: Task) {
    const failures = new Map<string, number>();
    const find = (id: string) => this.#store.placements.find((tile) => tile.id === id);
    const mayChange = (id: string) => askedByUser || !(find(id)?.pinned || BUILT_IN_IDS.includes(id));

    const trySource = defineTool({
      name: "try_source",
      label: "Try a source",
      description: "Fetches a public https URL or a home: source and returns a shortened sample, so you can see its structure.",
      parameters: Type.Object({
        url: Type.String({ description: "May contain {lat}, {lon} and {today}" }),
        find: Type.Optional(Type.String({ description: "For long text: show the part around this phrase" })),
      }),
      execute: async (_id, { url, find }) => {
        this.#startStep(`Checking ${hostOf(url)}`);
        const { contentType, data } = await readForAgent(url, home);
        return reply(`Content type: ${contentType}\n${sample(data, find)}`);
      },
    });

    const readTile = defineTool({
      name: "read_tile",
      label: "Read a tile",
      description: "Returns a tile on the dashboard with its HTML, so you can change part of it and save it again.",
      parameters: Type.Object({ id: Type.String() }),
      execute: async (_id, { id }) => {
        const placement = find(id);
        if (!placement) throw new Error(`There is no tile called ${id} on the dashboard`);
        return reply(JSON.stringify({ ...this.#store.read(id, placement.version), size: placement.size }));
      },
    });

    const saveTile = defineTool({
      name: "save_tile",
      label: "Save a tile",
      description: "Tests a tile with real data in the person's page, then shows it. Fails with the reason if the test fails.",
      executionMode: "sequential",
      parameters: Type.Object({
        id: Type.String({ description: "Short lowercase name with dashes. Reuse it to replace a tile" }),
        title: Type.String({ maxLength: 40 }),
        reason: Type.String({ maxLength: 120, description: "Empty for a built-in tile" }),
        size: oneOf(SIZES),
        picture: Type.Optional(Type.String({ maxLength: 100, description: PICTURE })),
        freshness: Type.Union([Type.Literal("live"), Type.Literal("scheduled"), Type.Literal("daily")]),
        sourceUrl: Type.String(),
        sourceName: Type.String({ maxLength: 40, description: "Who provides the data" }),
        sourcePage: Type.String({ description: "Web page where the person can check this data. May contain {lat}, {lon} and {today}" }),
        refreshSeconds: Type.Integer({ minimum: 60, maximum: 86_400 }),
        html: Type.String({ maxLength: 60_000 }),
      }),
      execute: async (_id, { size, picture, ...tile }) => {
        if (!isTileId(tile.id)) throw new Error("Use only lowercase letters, digits and dashes in the id");
        if (!mayChange(tile.id)) throw new Error("Only the person can change this tile. Leave it as it is");
        if ((failures.get(tile.id) ?? 0) >= MAX_TRIES_PER_TILE) throw new Error("This tile failed too often. Move on without it");
        this.#startStep(`Building ${tile.title}`);
        try {
          if (tile.sourceUrl !== LIST_SOURCE) checkUrl(fillUrl(tile.sourcePage, home));
          await readFeed(tile.sourceUrl, home, tile.refreshSeconds);
          const version = this.#store.addVersion(tile);
          const [{ problem, text }, noPhoto] = await Promise.all([
            this.#trials.try({ id: tile.id, version, size }),
            withoutPhoto(picture ? [picture] : []),
          ]);
          const shows = text && !isPrivate(tile.sourceUrl) ? ` It shows: ${text}` : "";
          if (problem) throw new Error(problem + shows);
          this.#store.show(tile.id, version, size);
          if (picture && !noPhoto) this.#store.setPicture(tile.id, picture);
          return reply(`The tile is on the dashboard.${noPhoto}${shows}`);
        } catch (error) {
          failures.set(tile.id, (failures.get(tile.id) ?? 0) + 1);
          throw new Error(`Tile test failed: ${(error as Error).message}`);
        }
      },
    });

    const updateDashboard = defineTool({
      name: "update_dashboard",
      label: "Update the dashboard",
      description: "Orders, resizes, removes or restores tiles, sets their photos, and saves the person's name and lasting preferences when they state them.",
      executionMode: "sequential",
      parameters: Type.Object({
        order: Type.Optional(Type.Array(Type.String(), { description: "Every tile id, in the order to show them" })),
        remove: Type.Optional(Type.Array(Type.String())),
        restore: Type.Optional(
          Type.Array(Type.String(), { description: `Built-in tiles to put back in their original form: ${BUILT_IN_IDS.join(", ")}` }),
        ),
        resize: Type.Optional(
          Type.Array(
            Type.Object({
              id: Type.String(),
              size: oneOf(SIZES),
            }),
          ),
        ),
        pictures: Type.Optional(
          Type.Array(Type.Object({ id: Type.String(), picture: Type.String({ maxLength: 100, description: `${PICTURE}. Empty for no photo` }) })),
        ),
        name: Type.Optional(Type.String({ maxLength: 40, description: "What the person asked to be called. The page greets them with it. Empty to forget it" })),
        preferences: Type.Optional(
          Type.Array(Type.String({ maxLength: 120 }), { maxItems: 20, description: "The full new list. Only what the person said" }),
        ),
      }),
      execute: async (_id, { order, remove = [], restore = [], resize = [], pictures = [], name, preferences }) => {
        this.#startStep("Arranging the dashboard");
        const fixed = [...remove, ...restore, ...[...resize, ...pictures].map(({ id }) => id)].filter((id) => !mayChange(id));
        if (fixed.length) throw new Error(`Only the person can change ${fixed.join(", ")}. Leave them as they are`);
        const restorable = [...startingTiles(home), LIST_TILE];
        const unavailable = restore.filter((id) => !restorable.some((tile) => tile.id === id));
        if (unavailable.length) throw new Error(`Not available in this city: ${unavailable.join(", ")}`);
        const missing = [...remove, ...[...resize, ...pictures].map(({ id }) => id)].filter((id) => !find(id));
        if (missing.length) throw new Error(`Not on the dashboard: ${missing.join(", ")}`);
        if ((preferences || name !== undefined) && !askedByUser) throw new Error("Only the person can change their name and preferences");
        for (const id of remove) this.#store.remove(id);
        for (const { id, version, size } of restorable) if (restore.includes(id)) this.#store.show(id, version, size);
        for (const { id, size } of resize) this.#store.resize(id, size);
        for (const { id, picture } of pictures) this.#store.setPicture(id, picture || undefined);
        // Unasked, the built-in tiles stay first, and an order that a person has arranged stays as it is.
        const isArranged = this.#store.placements.some(({ pinned }) => pinned);
        if (order && askedByUser) this.#store.reorder(order);
        else if (order && !isArranged) this.#store.reorder([...BUILT_IN_IDS, ...order]);
        if (name !== undefined) this.#store.setName(name);
        if (preferences) this.#store.setPreferences(preferences);
        return reply(`Done.${await withoutPhoto(pictures.map(({ picture }) => picture).filter(Boolean))}`);
      },
    });

    const when = {
      inSeconds: Type.Optional(Type.Integer({ minimum: 1, description: "For a time from now, such as 600 for in 10 minutes" })),
      at: Type.Optional(Type.String({ description: "For a clock time in this city, as yyyy-mm-dd hh:mm" })),
    };
    const text = Type.String({ minLength: 1, maxLength: 300, description: "Short, in the person's own words" });
    const findDue = ({ inSeconds, at }: { inSeconds?: number; at?: string }) => {
      if (inSeconds) return new Date(this.#askedAt + inSeconds * 1000).toISOString();
      if (!at) return undefined;
      const due = fromLocalTime(at, home.timezone);
      if (Date.parse(due) < Date.now() - 60_000) throw new Error(`${at} has already passed`);
      return due;
    };
    const updateList = defineTool({
      name: "update_list",
      label: "Update the list",
      description: "Adds, changes, ticks off or removes the person's reminders, to-dos and notes. One with a time alerts them when it's due.",
      executionMode: "sequential",
      parameters: Type.Object({
        add: Type.Optional(Type.Array(Type.Object({ text, ...when }))),
        change: Type.Optional(
          Type.Array(
            Type.Object({
              id: Type.String(), text: Type.Optional(text), ...when,
              noTime: Type.Optional(Type.Boolean({ description: "Takes its time away" })),
              done: Type.Optional(Type.Boolean()),
            }),
          ),
        ),
        remove: Type.Optional(Type.Array(Type.String(), { description: "Ids" })),
      }),
      execute: async (_id, { add = [], change = [], remove = [] }) => {
        this.#startStep("Updating your list");
        // Checked first, so a mistake in one doesn't leave the others half done.
        const added = add.map((item) => ({ text: item.text, due: findDue(item) }));
        const changed = change.map((item) => ({ ...item, due: item.noTime ? null : findDue(item) }));
        const unknown = [...remove, ...change.map(({ id }) => id)].filter((id) => !list.items.some((item) => item.id === id));
        if (unknown.length) throw new Error(`Not on the list: ${unknown.join(", ")}`);
        for (const item of added) list.add(item.text, item.due);
        for (const { id, text, due, done } of changed) {
          list.change(id, { text, due });
          if (done !== undefined) list.setDone(id, done);
        }
        for (const id of remove) list.remove(id);
        if (added.length) this.#store.showList();
        return reply(`Done. The list now: ${JSON.stringify(describeItems(list.items, home.timezone))}`);
      },
    });

    const colour = Type.String({ pattern: "^#[0-9a-fA-F]{6}$" });
    const palette = Type.Object({
      background: Type.Array(colour, { minItems: 1, maxItems: 3, description: "Page gradient, top to bottom" }),
      panel: colour,
      ink: colour,
      accents: Type.Array(colour, { minItems: 3, maxItems: 3, description: "Clearly different from each other" }),
    });
    const setDesign = defineTool({
      name: "set_design",
      label: "Set the design",
      description: "Restyles the whole dashboard at once. Text colours are adjusted for you where they'd be hard to read.",
      executionMode: "sequential",
      parameters: Type.Object({
        name: Type.String({ maxLength: 40 }),
        titleFont: oneOf(Object.keys(TITLE_FONTS) as Design["titleFont"][]),
        pattern: oneOf(PATTERNS),
        panels: oneOf(PANELS),
        radius: Type.Integer({ minimum: 0, maximum: 32 }),
        day: palette,
        night: palette,
        pictures: Type.Array(Type.String({ maxLength: 100, description: PICTURE }), {
          minItems: 1, maxItems: 3,
          description: "For the photo across the top: a skyline, landmark or street of this city, best first. The first with a wide photo is used, so give 3 and avoid tall, narrow subjects",
        }),
      }),
      execute: async (_id, { pictures, ...style }) => {
        const design = { ...style, picture: await chooseHeader(pictures) };
        this.#startStep(`Designing ${design.name}`);
        for (const theme of ["day", "night"] as const) lookOf(design, theme); // throws if it can't be drawn
        this.#store.setDesign(design);
        const photo = design.picture ? `The photo is of ${design.picture}` : "None of those articles has a photo, so the city's own is shown";
        return reply(`The dashboard has the new design. ${photo}.`);
      },
    });
    // A design someone chose only changes when the person asks.
    const designTools = askedByUser || !this.#store.design ? [setDesign] : [];

    const searchGateway = await findGateway("exa");
    return [trySource, readTile, saveTile, updateDashboard, updateList, ...designTools, ...(searchGateway ? [this.#createSearch(searchGateway)] : [])];
  }

  #createSearch(gateway: string) {
    return defineTool({
      name: "search_web",
      label: "Search the web",
      description: "Finds pages, for example a city's open data or this week's events.",
      parameters: Type.Object({ query: Type.String() }),
      execute: async (_id, { query }) => {
        this.#startStep(`Searching for ${query}`);
        const response = await fetch(`${gateway}/search`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query, numResults: 6, contents: { highlights: true } }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) throw new Error(`Search answered ${response.status}`);
        const { results } = await response.json();
        return reply(JSON.stringify(results.map(({ title, url, highlights }: any) => ({ title, url, highlights }))));
      },
    });
  }
}

/** Uses the Anthropic connector on a Sprite. Elsewhere, the logins Pi already has. */
async function connectModel() {
  const [provider, ...rest] = (process.env.MODEL ?? DEFAULT_MODEL).split("/");
  const id = rest.join("/");
  const modelRuntime = await ModelRuntime.create();
  const gateway = provider === "anthropic" ? await findGateway("anthropic") : undefined;
  if (gateway) {
    modelRuntime.registerProvider("anthropic", { baseUrl: gateway });
    // Pi insists on a key. The gateway adds the real one.
    await modelRuntime.setRuntimeApiKey("anthropic", "sprites-gateway");
  }
  const model = modelRuntime.getModel(provider!, id);
  if (!model) throw new Error(`There is no model called ${provider}/${id}`);
  return { modelRuntime, model: { ...model, maxTokens: Math.min(model.maxTokens, MAX_OUTPUT_TOKENS) } };
}

/** Pi reports a failed model call as a message instead of throwing. */
function findError(session: Session): string | undefined {
  const last = session.messages.at(-1);
  if (last?.role !== "assistant") return undefined;
  if (last.stopReason === "aborted") return STOPPED;
  if (last.stopReason === "error") {
    console.error("Model error:", last.errorMessage);
    if (/\b(402|429)\b/.test(last.errorMessage ?? "")) {
      return "The AI model is busy or its account is out of quota. Try again in a few minutes.";
    }
    return "The AI model didn't answer. The details are in the server log.";
  }
  return undefined;
}

function reply(text: string) {
  return { content: [{ type: "text" as const, text }], details: {} };
}

/** Tells the agent which articles have no photo. A missing photo is never worth failing for. */
async function withoutPhoto(articles: string[]): Promise<string> {
  const pictures = await Promise.all(articles.map((article) => findPicture(article).catch(() => undefined)));
  const missing = articles.filter((_, index) => !pictures[index]);
  return missing.length ? ` No photo found for ${missing.join(", ")}. Try another article with update_dashboard.` : "";
}

function hostOf(url: string): string {
  return URL.parse(url)?.host ?? "a source";
}

/** Shortens data enough for a model to read, while keeping its structure visible. */
export function sample(data: unknown, find?: string): string {
  if (typeof data !== "string") return JSON.stringify(shorten(data), null, 1).slice(0, SAMPLE_CHARACTERS);
  const text = data.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, "").replace(/\s+/g, " ");
  const at = find ? text.toLowerCase().indexOf(find.toLowerCase()) : 0;
  if (at < 0) return `"${find}" isn't in the text`;
  const from = Math.max(0, at - 500);
  return text.slice(from, from + SAMPLE_CHARACTERS);
}

function shorten(value: unknown): unknown {
  if (typeof value === "string") return value.length > 160 ? `${value.slice(0, 160)}…` : value;
  if (Array.isArray(value)) {
    const kept = value.slice(0, 3).map(shorten);
    return value.length > 3 ? [...kept, `… ${value.length - 3} more`] : kept;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shorten(item)]));
  }
  return value;
}
