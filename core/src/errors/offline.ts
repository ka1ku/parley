export type Log = (line: string) => void;

export class Outage {
  private since: number | null = null;
  private readonly labels = new Set<string>();

  constructor(
    private readonly log: Log = console.warn,
    private readonly now: () => number = Date.now,
  ) {}

  report(label: string, code: string): void {
    this.labels.add(label);
    if (this.since !== null) {
      return;
    }
    this.since = this.now();
    this.log(`offline (${code}) in ${label}: retrying quietly until the network is back`);
  }

  recovered(): void {
    if (this.since === null) {
      return;
    }
    const seconds = Math.round((this.now() - this.since) / 1000);
    const affected = [...this.labels].join(", ");
    this.since = null;
    this.labels.clear();
    this.log(`back online after ${seconds}s (${affected} retried)`);
  }
}
