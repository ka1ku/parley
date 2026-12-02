export type LaneOptions<Item> = {
  limit: number;
  keyOf: (item: Item) => string;
  handle: (item: Item) => Promise<void>;
  onError: (item: Item, error: unknown) => void;
};

export class Lanes<Item> {
  private readonly waiting = new Map<string, Item[]>();
  private readonly busy = new Set<string>();
  private readonly idleWaiters: (() => void)[] = [];

  constructor(private readonly options: LaneOptions<Item>) {}

  add(item: Item): void {
    const key = this.options.keyOf(item);
    const queue = this.waiting.get(key);
    if (queue) {
      queue.push(item);
    } else {
      this.waiting.set(key, [item]);
    }
    this.startWhatFits();
  }

  get running(): number {
    return this.busy.size;
  }

  idle(): Promise<void> {
    if (this.busy.size === 0 && this.waiting.size === 0) {
      return Promise.resolve();
    }
    return new Promise(this.waitForIdle);
  }

  private readonly waitForIdle = (resolve: () => void) => {
    this.idleWaiters.push(resolve);
  };

  private startWhatFits(): void {
    for (const key of this.waiting.keys()) {
      if (this.busy.size >= this.options.limit) {
        return;
      }
      if (!this.busy.has(key)) {
        this.runLane(key).catch(reportLaneBug);
      }
    }
  }

  private async runLane(key: string): Promise<void> {
    this.busy.add(key);
    const item = this.takeNext(key);
    try {
      await this.options.handle(item);
    } catch (error) {
      this.options.onError(item, error);
    }
    this.busy.delete(key);
    this.startWhatFits();
    this.wakeIdleWaiters();
  }

  private takeNext(key: string): Item {
    const queue = this.waiting.get(key);
    const item = queue?.shift();
    if (!queue || item === undefined) {
      throw new Error(`lane ${key} started with nothing waiting`);
    }
    if (queue.length === 0) {
      this.waiting.delete(key);
    }
    return item;
  }

  private wakeIdleWaiters(): void {
    if (this.busy.size > 0 || this.waiting.size > 0) {
      return;
    }
    for (const resolve of this.idleWaiters.splice(0)) {
      resolve();
    }
  }
}

function reportLaneBug(error: unknown) {
  console.error("lanes", error);
}
