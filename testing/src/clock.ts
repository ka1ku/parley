const DEFAULT_START = Date.parse("2026-11-30T10:00:00Z");

export class TestClock {
  now: number;

  constructor(start: number = DEFAULT_START) {
    this.now = start;
  }

  readonly read = (): number => {
    return this.now;
  };

  advance(ms: number): void {
    this.now += ms;
  }
}
