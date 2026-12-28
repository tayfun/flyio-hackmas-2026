// Runs Pi with four tools of our own. It gets no shell and no files: it reads untrusted web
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
import type { Home } from "./city.ts";
import { fillUrl, readFeed } from "./feeds.ts";
import { type CityFacts, describeSituation, SYSTEM_PROMPT } from "./prompt.ts";
import { allowSleep, findGateway, keepAwake } from "./sprite.ts";
import { isTileId, type TileStore } from "./tiles.ts";
import type { TrialRoom } from "./trial.ts";

const DEFAULT_MODEL = "moonshotai/kimi-k3.2-flash";
const RUN_LIMIT_MINUTES = 10;
const MAX_TRIES_PER_TILE = 3;
// Plenty for a tile. Kimi models allow a million, which could use up an account's rate limit.
const MAX_OUTPUT_TOKENS = 32_000;
const SAMPLE_CHARACTERS = 6_000;
const THINKING = "Thinking and writing";

type Session = Awaited<ReturnType<typeof createAgentSession>>["session"];
type Task = { home: Home; facts: CityFacts; request: string; askedByUser: boolean };

export class Agent {
  readonly #store: TileStore;
  readonly #trials: TrialRoom;
  #session?: Session;
  #status = "";
  #reply = "";

  constructor(store: TileStore, trials: TrialRoom) {
    this.#store = store;
    this.#trials = trials;
  }

  /** What the page shows about the agent. */
  get activity(): { busy: boolean; status: string; reply: string } {
    return { busy: this.#status !== "", status: this.#status, reply: this.#reply };
  }

  /** Adds a request to the work in progress. Returns false if there is none. */
  async steer(request: string): Promise<boolean> {
    if (!this.#session) return false;
    await this.#session.steer(`The person asks: ${request}`);
    return true;
  }

  async stop(): Promise<void> {
    await this.#session?.abort();
  }

  /** Works on one task until done. Problems end up in the reply, where the user can see them. */
  async run(task: Task): Promise<void> {
    if (this.#status) throw new Error("The agent is already working");
    this.#status = THINKING;
    this.#reply = "";
    this.#store.checkpoint();
    let timer: NodeJS.Timeout | undefined;
    try {
      await keepAwake(RUN_LIMIT_MINUTES + 5);
      const session = await this.#createSession(task);
      this.#session = session;
      session.subscribe((event) => {
        if (event.type === "tool_execution_end") this.#status = THINKING;
      });
      timer = setTimeout(() => void session.abort(), RUN_LIMIT_MINUTES * 60_000);
      await session.prompt(`${this.#describe(task)}\n\n${task.request}`);
      this.#reply = findError(session) ?? session.getLastAssistantText() ?? "";
    } catch (error) {
      console.error("Agent run failed:", error);
      this.#reply = `I couldn't finish: ${(error as Error).message.split("\n")[0]}`;
    } finally {
      clearTimeout(timer);
      this.#session?.dispose();
      this.#session = undefined;
      this.#store.dropUnusedCheckpoint();
      this.#status = "";
      await allowSleep();
    }
  }

  #describe({ home, facts }: Task): string {
    const tiles = this.#store.placements.map((placement) => {
      const { title, reason, sourceUrl } = this.#store.read(placement.id, placement.version);
      return { ...placement, title, reason, sourceUrl };
    });
    return describeSituation(home, facts, tiles, this.#store.preferences);
  }

  async #createSession(task: Task): Promise<Session> {
    const { modelRuntime, model } = await connectModel();
    const cwd = process.cwd();
    const agentDir = getAgentDir();
    const settingsManager = SettingsManager.inMemory({ retry: { enabled: true, maxRetries: 2 } });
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
      customTools: await this.#createTools(task),
      sessionManager: SessionManager.inMemory(cwd),
    });
    return session;
  }

  async #createTools({ home, askedByUser }: Task) {
    const failures = new Map<string, number>();
    const mayChange = (id: string) => askedByUser || !this.#store.placements.find((tile) => tile.id === id)?.pinned;

    const trySource = defineTool({
      name: "try_source",
      label: "Try a source",
      description: "Fetches a public https URL and returns a shortened sample, so you can see its structure.",
      parameters: Type.Object({
        url: Type.String({ description: "May contain {lat}, {lon} and {today}" }),
        find: Type.Optional(Type.String({ description: "For long text: show the part around this phrase" })),
      }),
      execute: async (_id, { url, find }) => {
        this.#status = `Checking ${hostOf(url)}`;
        const { contentType, data } = await readFeed(fillUrl(url, home), 60);
        return reply(`Content type: ${contentType}\n${sample(data, find)}`);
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
        reason: Type.String({ maxLength: 120 }),
        size: Type.Union([Type.Literal("small"), Type.Literal("wide"), Type.Literal("tall")]),
        freshness: Type.Union([Type.Literal("live"), Type.Literal("scheduled"), Type.Literal("daily")]),
        sourceUrl: Type.String(),
        sourceName: Type.String({ maxLength: 40, description: "Who provides the data" }),
        refreshSeconds: Type.Integer({ minimum: 60, maximum: 86_400 }),
        html: Type.String({ maxLength: 60_000 }),
      }),
      execute: async (_id, { size, ...tile }) => {
        if (!isTileId(tile.id)) throw new Error("Use only lowercase letters, digits and dashes in the id");
        if (!mayChange(tile.id)) throw new Error("The person pinned this tile. Leave it as it is");
        if ((failures.get(tile.id) ?? 0) >= MAX_TRIES_PER_TILE) throw new Error("This tile failed too often. Move on without it");
        this.#status = `Building ${tile.title}`;
        try {
          await readFeed(fillUrl(tile.sourceUrl, home), tile.refreshSeconds);
          const version = this.#store.addVersion(tile);
          const { problem, text } = await this.#trials.try({ id: tile.id, version, size });
          if (problem) throw new Error(problem);
          this.#store.show(tile.id, version, size);
          return reply(`The tile is on the dashboard.${text ? ` It shows: ${text}` : ""}`);
        } catch (error) {
          failures.set(tile.id, (failures.get(tile.id) ?? 0) + 1);
          throw new Error(`Tile test failed: ${(error as Error).message}`);
        }
      },
    });

    const updateDashboard = defineTool({
      name: "update_dashboard",
      label: "Update the dashboard",
      description: "Orders, resizes or removes tiles, and saves lasting preferences the person has stated.",
      executionMode: "sequential",
      parameters: Type.Object({
        order: Type.Optional(Type.Array(Type.String(), { description: "Tile ids, most important first" })),
        remove: Type.Optional(Type.Array(Type.String())),
        resize: Type.Optional(
          Type.Array(
            Type.Object({
              id: Type.String(),
              size: Type.Union([Type.Literal("small"), Type.Literal("wide"), Type.Literal("tall")]),
            }),
          ),
        ),
        preferences: Type.Optional(
          Type.Array(Type.String({ maxLength: 120 }), { maxItems: 20, description: "The full new list. Only what the person said" }),
        ),
      }),
      execute: async (_id, { order, remove = [], resize = [], preferences }) => {
        this.#status = "Arranging the dashboard";
        const pinned = [...remove, ...resize.map(({ id }) => id)].filter((id) => !mayChange(id));
        if (pinned.length) throw new Error(`The person pinned ${pinned.join(", ")}. Leave them as they are`);
        if (preferences && !askedByUser) throw new Error("Only the person can change preferences");
        for (const id of remove) this.#store.remove(id);
        for (const { id, size } of resize) this.#store.resize(id, size);
        if (order) this.#store.reorder(order);
        if (preferences) this.#store.setPreferences(preferences);
        return reply("Done");
      },
    });

    const searchGateway = await findGateway("exa");
    return [trySource, saveTile, updateDashboard, ...(searchGateway ? [this.#createSearch(searchGateway)] : [])];
  }

  #createSearch(gateway: string) {
    return defineTool({
      name: "search_web",
      label: "Search the web",
      description: "Finds pages, for example a city's open data or this week's events.",
      parameters: Type.Object({ query: Type.String() }),
      execute: async (_id, { query }) => {
        this.#status = `Searching for ${query}`;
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

/** Uses the Moonshot AI connector on a Sprite. Elsewhere, the logins Pi already has. */
async function connectModel() {
  const [provider, ...rest] = (process.env.MODEL ?? DEFAULT_MODEL).split("/");
  const id = rest.join("/");
  const modelRuntime = await ModelRuntime.create();
  const gateway = provider === "moonshotai" ? await findGateway("moonshot_ai") : undefined;
  if (gateway) {
    modelRuntime.registerProvider("moonshotai", { baseUrl: `${gateway}/v1` });
    // Pi insists on a key. The gateway adds the real one.
    await modelRuntime.setRuntimeApiKey("moonshotai", "sprites-gateway");
  }
  const model = modelRuntime.getModel(provider!, id) ?? (id === "kimi-k3.2-flash" ? kimiFlash(modelRuntime) : undefined);
  if (!model) throw new Error(`There is no model called ${provider}/${id}`);
  return { modelRuntime, model: { ...model, maxTokens: Math.min(model.maxTokens, MAX_OUTPUT_TOKENS) } };
}

/** Pi 1.12.0 doesn't list this model for Moonshot yet. It takes the same settings as Kimi K3. */
function kimiFlash(modelRuntime: ModelRuntime) {
  const k3 = modelRuntime.getModel("moonshotai", "kimi-k3");
  const cost = { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0.3 };
  return k3 && { ...k3, id: "kimi-k3.2-flash", name: "Kimi K3.2 Flash", cost };
}

/** Pi reports a failed model call as a message instead of throwing. */
function findError(session: Session): string | undefined {
  const last = session.messages.at(-1);
  if (last?.role !== "assistant") return undefined;
  if (last.stopReason === "aborted") return "Stopped. The tiles finished so far are kept.";
  if (last.stopReason === "error") {
    console.error("Model error:", last.errorMessage);
    return "The AI model didn't answer. The details are in the server log.";
  }
  return undefined;
}

function reply(text: string) {
  return { content: [{ type: "text" as const, text }], details: {} };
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
