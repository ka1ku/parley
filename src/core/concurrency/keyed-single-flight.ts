type Flight = { again: boolean; done: Promise<void> };

export class KeyedSingleFlight {
  private readonly pass: (key: string) => Promise<void>;
  private readonly flights = new Map<string, Flight>();

  constructor(pass: (key: string) => Promise<void>) {
    this.pass = pass;
  }

  readonly run = (key: string): Promise<void> => {
    const flying = this.flights.get(key);
    if (flying) {
      flying.again = true;
      return flying.done;
    }
    const flight: Flight = { again: false, done: Promise.resolve() };
    this.flights.set(key, flight);
    flight.done = this.loop(key, flight);
    return flight.done;
  };

  private async loop(key: string, flight: Flight): Promise<void> {
    try {
      do {
        flight.again = false;
        await this.pass(key);
      } while (flight.again);
    } finally {
      this.flights.delete(key);
    }
  }
}
