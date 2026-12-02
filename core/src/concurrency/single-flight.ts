export class SingleFlight {
  private readonly pass: () => Promise<void>;
  private running: Promise<void> | null = null;
  private again = false;

  constructor(pass: () => Promise<void>) {
    this.pass = pass;
  }

  readonly run = (): Promise<void> => {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop().finally(() => {
      this.running = null;
    });
    return this.running;
  };

  private async loop(): Promise<void> {
    do {
      this.again = false;
      await this.pass();
    } while (this.again);
  }
}
