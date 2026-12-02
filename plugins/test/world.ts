import {
  createBot,
  createTrigger,
  MemoryStore,
  untag,
  type Bot,
  type Inbound,
  type Mention,
  type Part,
  type Plugin,
  type Reporter,
  type Sent,
  type Target,
  type Transport,
} from "@parley/core";

export const [KAI, JO, SAM] = ["+15550001111", "+15550002222", "+15550003333"];
export const GROUP = "chat-group-1";
export const TRIGGER = createTrigger("parley");

export type SentCall = { target: Target; parts: Part[] };

export class RecordingTransport implements Transport {
  readonly sends: SentCall[] = [];

  send = async (target: Target, parts: Part[]): Promise<Sent> => {
    this.sends.push({ target, parts });
    return { chatId: chatIdOf(target), messageId: `guid-${this.sends.length}` };
  };

  async watch(): Promise<void> {}

  async close(): Promise<void> {}
}

export class TestClock {
  constructor(public at: number) {}

  now = (): number => {
    return this.at;
  };

  advance(ms: number) {
    this.at += ms;
  }
}

export type World<X extends object> = {
  bot: Bot<X>;
  store: MemoryStore;
  transport: RecordingTransport;
  clock: TestClock;
  errors: string[];
  said(): string[];
};

export type WorldSetup = { clock?: TestClock; store?: MemoryStore };

export function worldWith<X extends object>(
  plugins: Plugin<X>[],
  setup: WorldSetup = {},
): World<X> {
  const time = clockOf(setup.clock);
  const store = storeOf(setup.store, time);
  const transport = new RecordingTransport();
  const errors: string[] = [];
  const bot = createBot<X>({
    stores: { inbox: store, people: store, outbox: store },
    trigger: TRIGGER,
    transport,
    plugins,
    now: time.now,
    reporter: new RecordingReporter(errors),
  });
  const said = () => transport.sends.map(describeSend);
  return { bot, store, transport, clock: time, errors, said };
}

export class Inbounds {
  private count = 0;

  dm(sender: string, value: string): Inbound {
    return this.event({ chatId: `dm-${sender}`, isGroup: false, sender, value, mentions: [] });
  }

  group(sender: string, value: string, chatId: string = GROUP): Inbound {
    return this.event({ chatId, isGroup: true, sender, value, mentions: [] });
  }

  tagged(sender: string, value: string, mentions: Mention[]): Inbound {
    return this.event({ chatId: GROUP, isGroup: true, sender, value, mentions });
  }

  private event(input: EventInput): Inbound {
    this.count += 1;
    return {
      chatId: input.chatId,
      isGroup: input.isGroup,
      messageId: `in-${this.count}`,
      sender: input.sender,
      parts: [{ type: "text", value: input.value, mentions: input.mentions }],
    };
  }
}

type EventInput = {
  chatId: string;
  isGroup: boolean;
  sender: string;
  value: string;
  mentions: Mention[];
};

export function describeSend(call: SentCall): string {
  return call.parts.map(describePart).join(" | ");
}

function describePart(part: Part): string {
  if (part.type === "text") {
    return untag(part.value).text;
  }
  if (part.type === "link") {
    return part.value;
  }
  return `[${part.type}]`;
}

function chatIdOf(target: Target): string {
  if (target.chatId) {
    return target.chatId;
  }
  return `dm-${target.handles.join(",")}`;
}

function clockOf(clock: TestClock | undefined): TestClock {
  if (clock === undefined) {
    return new TestClock(Date.parse("2026-11-30T10:00:00Z"));
  }
  return clock;
}

function storeOf(store: MemoryStore | undefined, clock: TestClock): MemoryStore {
  if (store === undefined) {
    return new MemoryStore({ now: clock.now });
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
