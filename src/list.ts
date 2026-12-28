// The person's to-dos, notes and reminders. They're all the same thing: a text, and a time if it's a reminder.
//
// Kept apart from the tiles, because it's the same list in every city and undoing a tile must not lose a note.

import { join } from "node:path";
import { readJson, writeJson } from "./files.ts";

export type Item = {
  id: string;
  text: string;
  created: string;
  /** When to alert the person. Times are ISO strings in UTC. */
  due?: string;
  /** When they closed the alert. Until then the page keeps showing it. */
  dismissed?: string;
  done?: string;
};
export type ItemChange = { text?: string; due?: string | null };

const MAX_ITEMS = 200;
const KEEP_DONE_MS = 24 * 60 * 60_000; // in case it was ticked by mistake

export class ListStore {
  readonly #path: string;
  #items: Item[];

  constructor(folder: string) {
    this.#path = join(folder, "list.json");
    this.#items = readJson(this.#path) ?? [];
  }

  /** Reminders first, soonest at the top. Then the rest, oldest first, and what's done at the end. */
  get items(): readonly Item[] {
    const rank = ({ done, due }: Item) => (done ? 2 : due ? 0 : 1);
    return this.#items
      .filter(({ done }) => !done || Date.now() - Date.parse(done) < KEEP_DONE_MS)
      .sort((a, b) => rank(a) - rank(b) || (a.due ?? a.created).localeCompare(b.due ?? b.created));
  }

  add(text: string, due?: string): Item {
    this.#items = [...this.items]; // drops what was done long ago
    if (this.#items.length >= MAX_ITEMS) throw new Error("The list is full. Remove something first");
    const id = String(1 + Math.max(0, ...this.#items.map((item) => Number(item.id))));
    const item: Item = { id, text, created: new Date().toISOString(), ...(due && { due }) };
    this.#items.push(item);
    this.#save();
    return item;
  }

  /** A new time makes the reminder go off again. A time of null takes it away. */
  change(id: string, { text, due }: ItemChange): void {
    const item = this.#find(id);
    if (text) item.text = text;
    if (due !== undefined) {
      delete item.dismissed;
      delete item.done;
      if (due) item.due = due;
      else delete item.due;
    }
    this.#save();
  }

  setDone(id: string, isDone: boolean): void {
    const item = this.#find(id);
    if (isDone) item.done = new Date().toISOString();
    else delete item.done;
    this.#save();
  }

  dismiss(id: string): void {
    this.#find(id).dismissed = new Date().toISOString();
    this.#save();
  }

  remove(id: string): void {
    const item = this.#find(id);
    this.#items = this.#items.filter((one) => one !== item);
    this.#save();
  }

  #find(id: string): Item {
    const item = this.#items.find((one) => one.id === id);
    if (!item) throw new Error(`There is no item ${id} on the list`);
    return item;
  }

  #save(): void {
    writeJson(this.#path, this.#items);
  }
}

export const list = new ListStore(process.env.DATA_DIR ?? "data");

/** Turns a time such as "2026-12-28 18:00" on a clock in `timezone` into UTC. */
export function fromLocalTime(local: string, timezone: string): string {
  const wanted = Date.parse(`${local.replace(" ", "T")}Z`);
  if (Number.isNaN(wanted)) throw new Error(`"${local}" isn't a time. Write it as yyyy-mm-dd hh:mm`);
  let time = wanted;
  // The second round is for times close to a clock change.
  for (let round = 0; round < 2; round++) time += wanted - Date.parse(`${localTime(time, timezone).replace(" ", "T")}Z`);
  return new Date(time).toISOString();
}

/** The opposite: "2026-12-28 18:00:00" in `timezone`. */
export function localTime(time: number | string, timezone: string): string {
  return new Date(time).toLocaleString("sv-SE", { timeZone: timezone });
}
