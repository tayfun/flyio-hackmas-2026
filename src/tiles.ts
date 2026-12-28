// Saves the user's home, preferences and tiles as plain files.
//
// A tile version never changes once written. The board is a list of which version to show, so
// undo only has to bring back an earlier list (and the design and preferences that went with it).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LIST_TILE, readBuiltIn, startingTiles } from "./built-in.ts";
import type { Home } from "./city.ts";
import type { Design } from "./design.ts";
import { readJson, writeJson } from "./files.ts";

export const SIZES = ["small", "wide", "tall", "large"] as const;
export type Size = (typeof SIZES)[number];

export type Tile = {
  id: string;
  title: string;
  /** Why this matters here, shown to the user. Empty for built-in tiles. */
  reason: string;
  freshness: "live" | "scheduled" | "daily";
  /** Public https, which may contain {lat}, {lon} and {today}, or one of our own home: sources. */
  sourceUrl: string;
  sourceName: string;
  /** Where a person can check the data. Tiles from before this existed fall back to sourceUrl. */
  sourcePage?: string;
  refreshSeconds: number;
  html: string;
};

export type Placement = {
  id: string;
  version: number;
  size: Size;
  pinned: boolean;
  /** Wikipedia article whose photo is shown behind the title. */
  picture?: string;
};

/** Where tiles are on the grid, in cells. */
export type Places = Record<string, { x: number; y: number }>;

type Arrangement = {
  tiles: Placement[];
  /** What the person arranged, for each number of columns that fits on a screen. Other tiles fill the free spots. */
  places?: Record<number, Places>;
  design?: Design;
};
/** One time the agent worked: what it was asked, what it did and what it answered. */
export type Run = { at: string; request: string; steps: string[]; reply: string };
type Checkpoint = Arrangement & { preferences: string[] };
/** `home` is the address in this city. Without one, the city is not in the person's list. */
type Board = Arrangement & { home?: Home; history: Checkpoint[]; runs?: Run[] };
type State = { home?: Home; name?: string; preferences: string[]; boards: Record<string, Board> };

const HISTORY_LIMIT = 20;
const RUN_LIMIT = 50;

export class TileStore {
  readonly #folder: string;
  #state: State = { preferences: [], boards: {} };

  constructor(folder: string) {
    this.#folder = folder;
    this.#state = readJson(this.#statePath) ?? this.#state;
    if (this.home) this.#board.home = this.home; // saved before there was a list of cities
  }

  get home(): Home | undefined {
    return this.#state.home;
  }

  /** What the person wants to be called, if they said so. */
  get name(): string | undefined {
    return this.#state.name;
  }

  setName(name: string): void {
    this.#state.name = name.trim() || undefined;
    this.#save();
  }

  get preferences(): readonly string[] {
    return this.#state.preferences;
  }

  get placements(): readonly Placement[] {
    return this.#board.tiles;
  }

  get places(): Record<number, Places> {
    return this.#board.places ?? {};
  }

  /** Undefined until someone has chosen one. */
  get design(): Design | undefined {
    return this.#board.design;
  }

  setDesign(design: Design): void {
    this.#board.design = design;
    this.#save();
  }

  /** What the agent did in this city, oldest first. Undo leaves it alone. */
  get runs(): readonly Run[] {
    return this.#board.runs ?? [];
  }

  addRun(run: Run): void {
    this.#board.runs = [...this.runs, run].slice(-RUN_LIMIT);
    this.#save();
  }

  get canUndo(): boolean {
    return this.#board.history.length > 0;
  }

  /** The person's cities, one address in each. */
  get homes(): Home[] {
    return Object.values(this.#state.boards).flatMap(({ home }) => home ?? []);
  }

  /** Each city keeps its own board, so going back to one is instant. */
  setHome(home: Home): void {
    this.#state.home = home;
    this.#board.home = home;
    this.#save();
  }

  /** Takes a city off the list. Its board is kept, for when it's added again. */
  forgetHome(label: string): void {
    for (const board of Object.values(this.#state.boards)) {
      if (board.home?.label === label && label !== this.home?.label) delete board.home;
    }
    this.#save();
  }

  setPreferences(preferences: string[]): void {
    this.#state.preferences = preferences;
    this.#save();
  }

  /** Writes a new version without showing it. */
  addVersion(tile: Tile): number {
    const last = this.placements.find(({ id }) => id === tile.id)?.version ?? 0;
    let version = last + 1;
    while (this.#exists(tile.id, version)) version++;
    writeJson(this.#tilePath(tile.id, version), tile);
    return version;
  }

  read(id: string, version: number): Tile {
    if (version === 0) return readBuiltIn(id);
    return JSON.parse(readFileSync(this.#tilePath(id, version), "utf8"));
  }

  /** Marks a point that undo returns to. */
  checkpoint(): void {
    const { history } = this.#board;
    history.push(this.#current());
    if (history.length > HISTORY_LIMIT) history.shift();
    this.#save();
  }

  /** Forgets the last checkpoint if nothing changed after it. */
  dropUnusedCheckpoint(): void {
    const { history } = this.#board;
    if (JSON.stringify(history.at(-1)) === JSON.stringify(this.#current())) history.pop();
    this.#save();
  }

  undo(): void {
    const { tiles, places, preferences, design } = this.#board.history.pop() ?? this.#current();
    this.#board.tiles = tiles;
    this.#board.places = places;
    this.#board.design = design;
    this.#state.preferences = preferences;
    this.#save();
  }

  #current(): Checkpoint {
    return structuredClone({
      tiles: this.#board.tiles,
      places: this.#board.places,
      preferences: this.#state.preferences,
      design: this.#board.design,
    });
  }

  /** Shows a version, in the tile's current place if it has one. */
  show(id: string, version: number, size: Size): void {
    const placement = this.#find(id);
    if (placement) Object.assign(placement, { version, size });
    else this.#board.tiles.push({ id, version, size, pinned: false });
    this.#save();
  }

  /** Puts the to-do list on the board, unless it's there already or the person took it off. */
  showList(): void {
    const { id, version, size } = LIST_TILE;
    if (this.#find(id) || this.preferences.includes(hides(this.read(id, version).title))) return;
    this.show(id, version, size);
  }

  setPicture(id: string, picture: string | undefined): void {
    const placement = this.#find(id);
    if (placement) placement.picture = picture;
    this.#save();
  }

  remove(id: string): void {
    this.#board.tiles = this.#board.tiles.filter((tile) => tile.id !== id);
    this.#save();
  }

  resize(id: string, size: Size): void {
    const placement = this.#find(id);
    if (placement) placement.size = size;
    this.#save();
  }

  pin(id: string, pinned: boolean): void {
    const placement = this.#find(id);
    if (placement) placement.pinned = pinned;
    this.#save();
  }

  /** Keeps where a person put the tiles, and puts the list in the same order for screens of another size. */
  arrange(columns: number, places: Places): void {
    this.#board.places = { ...this.#board.places, [columns]: places };
    const rank = ({ id }: Placement) => (places[id] ? places[id].y * columns + places[id].x : Infinity);
    this.#board.tiles.sort((a, b) => rank(a) - rank(b) || 0);
    this.#save();
  }

  /** Puts the named tiles first, in that order. The rest keep theirs. Replaces what was arranged by hand. */
  reorder(ids: string[]): void {
    const rank = (id: string) => (ids.includes(id) ? ids.indexOf(id) : ids.length);
    this.#board.tiles.sort((a, b) => rank(a.id) - rank(b.id));
    delete this.#board.places;
    this.#save();
  }

  #find(id: string): Placement | undefined {
    return this.#board.tiles.find((tile) => tile.id === id);
  }

  get #cityKey(): string {
    if (!this.home) return "none";
    return `${this.home.city}-${this.home.country}`.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
  }

  get #board(): Board {
    return (this.#state.boards[this.#cityKey] ??= { tiles: this.home ? startingTiles(this.home) : [], history: [] });
  }

  get #statePath(): string {
    return join(this.#folder, "state.json");
  }

  #tilePath(id: string, version: number): string {
    if (!isTileId(id) || !Number.isInteger(version)) throw new Error("Not a tile");
    return join(this.#folder, "tiles", this.#cityKey, id, `${version}.json`);
  }

  #exists(id: string, version: number): boolean {
    try {
      this.read(id, version);
      return true;
    } catch {
      return false;
    }
  }

  #save(): void {
    writeJson(this.#statePath, this.#state);
  }
}

export function isTileId(id: string): boolean {
  return /^[a-z0-9-]{1,40}$/.test(id);
}

/** What's remembered when someone removes a tile. */
export function hides(title: string): string {
  return `Don't show "${title}"`;
}
