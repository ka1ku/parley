export class Claim {
  held = false;
  finished = false;
  readonly done: Promise<void>;
  private resolve: () => void = noop;

  constructor() {
    this.done = new Promise(this.keep);
  }

  finish(): void {
    this.finished = true;
    this.resolve();
  }

  private readonly keep = (resolve: () => void) => {
    this.resolve = resolve;
  };
}

export class Claims {
  private readonly claims = new Map<string, Claim>();

  of(id: string): Claim {
    const existing = this.claims.get(id);
    if (existing) {
      return existing;
    }
    const claim = new Claim();
    this.claims.set(id, claim);
    return claim;
  }

  take(id: string): boolean {
    const claim = this.of(id);
    if (claim.held) {
      return false;
    }
    claim.held = true;
    return true;
  }

  finish(id: string): void {
    const claim = this.claims.get(id);
    if (!claim) {
      return;
    }
    this.claims.delete(id);
    claim.finish();
  }

  forget(id: string): void {
    const claim = this.claims.get(id);
    if (claim && !claim.held) {
      this.claims.delete(id);
    }
  }
}

function noop() {
  return;
}
