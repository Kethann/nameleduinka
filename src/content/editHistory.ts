/** Bounded, in-memory edit history. Does not retain media or browser object URLs. */
export class EditHistory<T> {
  private entries: T[] = [];
  private group = '';
  private changedAt = -Infinity;
  constructor(private readonly limit = 50) {}
  get canUndo(): boolean { return this.entries.length > 0; }
  record(value: T, group: string, now = performance.now()): void {
    // A continuous slider drag or typing burst is one edit, not hundreds of steps.
    if (group !== this.group || now - this.changedAt > 600 || !this.canUndo) {
      this.entries.push(structuredClone(value));
      if (this.entries.length > this.limit) this.entries.shift();
    }
    this.group = group;
    this.changedAt = now;
  }
  undo(): T | undefined {
    this.group = '';
    this.changedAt = -Infinity;
    return this.entries.pop();
  }
  clear(): void { this.entries = []; this.group = ''; this.changedAt = -Infinity; }
}
