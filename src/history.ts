// Undo and redo for the diagram, kept as a stack of saved snapshots.

import type { Diagram } from "./model";

const LIMIT = 200;

export class History {
  private past: string[] = [];
  private future: string[] = [];

  /** Call before a change, with the diagram as it is now. */
  record(d: Diagram): void {
    const snap = JSON.stringify(d);
    if (this.past[this.past.length - 1] === snap) return;
    this.past.push(snap);
    if (this.past.length > LIMIT) this.past.shift();
    this.future = [];
  }

  /** Drops the last record, for a change that turned out to change nothing. */
  dropLast(current: Diagram): void {
    if (this.past[this.past.length - 1] === JSON.stringify(current)) this.past.pop();
  }

  undo(current: Diagram): Diagram | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(JSON.stringify(current));
    return JSON.parse(prev) as Diagram;
  }

  redo(current: Diagram): Diagram | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(JSON.stringify(current));
    return JSON.parse(next) as Diagram;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }
}
