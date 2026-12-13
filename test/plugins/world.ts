import {
  type Bot,
  createBot,
  MemoryStore,
  type Plugin,
  type Reporter,
  TriggerUtils,
} from "../../src/core/index.js";
import { FakeTransport, Inbounds as KitInbounds, TestClock } from "../../src/testing/index.js";

export { TestClock } from "../../src/testing/index.js";

export const [KAI, JO, SAM] = ["+15550001111", "+15550002222", "+15550003333"];
export const GROUP = "chat-group-1";
export const TRIGGER = TriggerUtils.createTrigger("parley");

export type World<X extends object> = {
  bot: Bot<X>;
  store: MemoryStore;
  transport: FakeTransport;
  clock: TestClock;
  errors: string[];
  said(): string[];
};

export type WorldSetup = { clock?: TestClock; store?: MemoryStore };

export class Inbounds extends KitInbounds {
  constructor() {
    super({ chatId: GROUP });
  }
}

export function worldWith<X extends object>(
  plugins: Plugin<X>[],
  setup: WorldSetup = {},
): World<X> {
  const time = clockOf(setup.clock);
  const store = storeOf(setup.store, time);
  const transport = new FakeTransport();
  const errors: string[] = [];
  const bot = createBot<X>({
    stores: { inbox: store, people: store, outbox: store },
    trigger: TRIGGER,
    transport,
    plugins,
    now: time.read,
    reporter: new RecordingReporter(errors),
  });
  return { bot, store, transport, clock: time, errors, said: new Said(transport).read };
}

class Said {
  constructor(private readonly transport: FakeTransport) {}

  readonly read = (): string[] => {
    return this.transport.said();
  };
}

function clockOf(clock: TestClock | undefined): TestClock {
  if (clock === undefined) {
    return new TestClock();
  }
  return clock;
}

function storeOf(store: MemoryStore | undefined, clock: TestClock): MemoryStore {
  if (store === undefined) {
    return new MemoryStore({ now: clock.read });
  }
  return store;
}

class RecordingReporter implements Reporter {
  constructor(private readonly errors: string[]) {}

  report = (label: string): void => {
    this.errors.push(label);
  };

  recovered = (): void => {};

  isOffline = (): boolean => {
    return false;
  };
}
