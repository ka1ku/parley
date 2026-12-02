export type Release = () => void;

export class KeyedLock {
  private readonly tails = new Map<string, Promise<void>>();

  async acquire(key: string): Promise<Release> {
    const before = this.tails.get(key);
    const hold = new Hold(key, this.tails);
    this.tails.set(key, hold.released);
    if (before) {
      await before;
    }
    return hold.release;
  }
}

class Hold {
  readonly released: Promise<void>;
  private resolve: () => void = noop;

  constructor(
    private readonly key: string,
    private readonly tails: Map<string, Promise<void>>,
  ) {
    this.released = new Promise(this.keep);
  }

  readonly release = (): void => {
    if (this.tails.get(this.key) === this.released) {
      this.tails.delete(this.key);
    }
    this.resolve();
  };

  private readonly keep = (resolve: () => void) => {
    this.resolve = resolve;
  };
}

function noop() {
  return;
}
