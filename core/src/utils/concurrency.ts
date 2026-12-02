export class ConcurrencyUtils {
  static async eachLimited<Item>(
    items: Item[],
    limit: number,
    work: (item: Item) => Promise<void>,
  ): Promise<void> {
    const queue = new WorkQueue(items, work);
    const workers = Math.min(limit, items.length);
    const running: Promise<void>[] = [];
    for (let i = 0; i < workers; i++) {
      running.push(queue.worker());
    }
    await Promise.all(running);
    queue.throwFirstError();
  }
}

class WorkQueue<Item> {
  private next = 0;
  private readonly errors: unknown[] = [];

  constructor(
    private readonly items: Item[],
    private readonly work: (item: Item) => Promise<void>,
  ) {}

  readonly worker = async (): Promise<void> => {
    while (this.next < this.items.length) {
      const item = this.items[this.next] as Item;
      this.next++;
      try {
        await this.work(item);
      } catch (error) {
        this.errors.push(error);
      }
    }
  };

  throwFirstError(): void {
    if (this.errors.length > 0) {
      throw this.errors[0];
    }
  }
}
