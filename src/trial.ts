// Tries a new tile in the user's open page before anyone sees it.
// The page picks up `current` when it polls, draws the tile out of sight, and reports back.

import type { Size } from "./tiles.ts";

type Candidate = { id: string; version: number; size: Size };
export type TrialReport = { problem?: string; text?: string };

type Pending = { key: string; candidate: Candidate; seen: boolean; finish: (report: TrialReport) => void };

const TIMEOUT_MS = 15_000;

export class TrialRoom {
  #pending?: Pending;
  #count = 0;

  /** What the page should try now. */
  take(): (Candidate & { key: string }) | undefined {
    if (!this.#pending) return undefined;
    this.#pending.seen = true;
    return { key: this.#pending.key, ...this.#pending.candidate };
  }

  try(candidate: Candidate): Promise<TrialReport> {
    return new Promise((resolve) => {
      const finish = (report: TrialReport) => {
        clearTimeout(timer);
        this.#pending = undefined;
        resolve(report);
      };
      const pending: Pending = { key: String(++this.#count), candidate, seen: false, finish };
      const timer = setTimeout(
        // With no page open there is nobody to show a broken tile to, and the data was already checked.
        () => finish(pending.seen ? { problem: "The tile froze: it didn't answer in time" } : {}),
        TIMEOUT_MS,
      );
      this.#pending = pending;
    });
  }

  report(key: string, report: TrialReport): void {
    if (this.#pending?.key === key) this.#pending.finish(report);
  }
}
