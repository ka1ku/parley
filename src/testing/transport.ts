import type {
  Capabilities,
  History,
  Inbound,
  Membership,
  Part,
  RecentText,
  Roster,
  Sent,
  Target,
  Transport,
} from "../core/index.js";
import { ChatUtils } from "./utils/chats.js";
import { ReadOutUtils } from "./utils/read-out.js";

export type FakeTransportOptions = { capabilities?: Partial<Capabilities> };

export type TransportSend = { target: Target; parts: Part[] };

const ALL_CAPABILITIES: Capabilities = {
  reactions: true,
  inlineReplies: true,
  mentions: true,
  effects: ["confetti", "fireworks", "balloons"],
  contactCard: true,
  pauses: true,
};

const NOT_WATCHING = "nobody is watching the fake transport yet";

export class FakeTransport implements Transport, History, Roster {
  readonly capabilities: Capabilities;
  readonly calls: string[] = [];
  readonly sends: TransportSend[] = [];
  readonly texts: RecentText[] = [];
  private readonly members = new Map<string, Membership>();
  private readonly failures: Error[] = [];
  private onEvent: ((event: Inbound) => void) | null = null;

  constructor(options: FakeTransportOptions = {}) {
    this.capabilities = { ...ALL_CAPABILITIES, ...options.capabilities };
  }

  send = async (target: Target, parts: Part[]): Promise<Sent> => {
    this.calls.push(`send ${chatIdOf(target)}`);
    this.sends.push({ target, parts });
    const failure = this.failures.shift();
    if (failure !== undefined) {
      throw failure;
    }
    return { chatId: chatIdOf(target), messageId: `guid-${this.sends.length}` };
  };

  watch = async (onEvent: (event: Inbound) => void): Promise<void> => {
    this.calls.push("watch");
    this.onEvent = onEvent;
  };

  close = async (): Promise<void> => {
    this.calls.push("close");
    this.onEvent = null;
  };

  recent = async (chatId: string, since: Date, limit: number): Promise<RecentText[]> => {
    this.calls.push(`recent ${chatId}`);
    return this.texts.slice(-limit);
  };

  memberships = async (): Promise<Membership[]> => {
    this.calls.push("memberships");
    return [...this.members.values()].map(copyOf);
  };

  emit(event: Inbound): void {
    if (this.onEvent === null) {
      throw new Error(NOT_WATCHING);
    }
    this.onEvent(event);
  }

  failNext(error: Error): void {
    this.failures.push(error);
  }

  setMembership(chatId: string, joined: boolean, members: string[]): void {
    this.members.set(chatId, { chatId, joined, members: [...members] });
  }

  said(): string[] {
    return this.sends.map(readSend);
  }

  readonly tick = (): Promise<void> => {
    return new Promise(waitAMoment);
  };
}

function waitAMoment(resolve: () => void): void {
  setTimeout(resolve, 0);
}

function readSend(send: TransportSend): string {
  return ReadOutUtils.readParts(send.parts);
}

function chatIdOf(target: Target): string {
  if (target.chatId !== undefined) {
    return target.chatId;
  }
  return ChatUtils.dmChatOf(target.handles.join(","));
}

function copyOf(membership: Membership): Membership {
  return { ...membership, members: [...membership.members] };
}
