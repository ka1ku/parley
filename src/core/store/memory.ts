import type { Json } from "../utils/json.js";
import type { Part } from "../utils/parts.js";
import type { Inbound } from "../transport/types.js";
import type {
  CoreStore,
  Destination,
  Failure,
  Outbound,
  OutboundRow,
  OutboundStatus,
  QueuedMessage,
  ReactedMessage,
  Recorded,
} from "./types.js";

export type MemoryPerson = { handle: string; name: string | null } & Record<string, unknown>;

export type MemoryMessage = {
  id: string;
  conversationId: string;
  direction: "in" | "out";
  parts: unknown;
  sender: string | null;
  deliveredId: string | null;
  status: OutboundStatus | "received";
  idempotencyKey: string | null;
  attempts: number;
  notBefore: number;
  lastError: string | null;
  createdAt: number;
  action: { name: string; data: Record<string, Json> } | null;
};

export type MemoryConversation = {
  id: string;
  isGroup: boolean;
  introduced: boolean;
  chatId: string | null;
  participants: string[];
} & Record<string, unknown>;

export type MemoryStoreOptions = { now?: () => number };

const CLAIM_LIMIT = 20;
const CLAIM_HOLD_MS = 2 * 60_000;

export class MemoryStore implements CoreStore {
  readonly people = new Map<string, MemoryPerson>();
  readonly conversations = new Map<string, MemoryConversation>();
  readonly messages: MemoryMessage[] = [];
  private readonly chats = new Map<string, string>();
  private readonly groupsByHandles = new Map<string, string>();
  private readonly now: () => number;
  private groupCount = 0;
  private inboundCount = 0;
  private outboundCount = 0;

  constructor(options: MemoryStoreOptions = {}) {
    this.now = clockOf(options.now);
  }

  conversationOfChat(chatId: string): string | null {
    const conversationId = this.chats.get(chatId);
    if (conversationId === undefined) {
      return null;
    }
    return conversationId;
  }

  addGroup(chatId: string, conversationId?: string): string {
    const id = this.newGroup(conversationId);
    this.conversation(id).chatId = chatId;
    this.chats.set(chatId, id);
    return id;
  }

  addSent(input: { conversationId: string; parts: Part[]; deliveredId: string }): MemoryMessage {
    const message = this.newMessage(input.conversationId, "out", input.parts);
    message.status = "sent";
    message.deliveredId = input.deliveredId;
    return message;
  }

  async record(event: Inbound): Promise<Recorded | null> {
    if (this.messages.some((message) => isInboundCopy(message, event))) {
      return null;
    }
    const conversationId = this.conversationForChat(event);
    this.addParticipant(conversationId, event.sender);
    const message = this.newMessage(conversationId, "in", event.parts);
    message.sender = event.sender;
    message.deliveredId = event.messageId;
    message.status = "received";
    return { messageId: message.id, conversationId };
  }

  async sentParts(deliveredId: string): Promise<unknown | null> {
    const message = this.delivered(deliveredId);
    if (!message || message.direction !== "out") {
      return null;
    }
    return message.parts;
  }

  async reactedTo(deliveredId: string): Promise<ReactedMessage | null> {
    const message = this.delivered(deliveredId);
    if (!message) {
      return null;
    }
    return { conversationId: message.conversationId, action: message.action };
  }

  async lastGroupOf(handle: string): Promise<string | null> {
    const inGroups = this.messages.filter((message) => this.isGroupInbound(message, handle));
    const latest = inGroups.at(-1);
    if (!latest) {
      return null;
    }
    return latest.conversationId;
  }

  async attach(messageId: string, action: string, data: Record<string, Json>): Promise<void> {
    const message = this.message(messageId);
    if (message.action) {
      return;
    }
    message.action = { name: action, data };
  }

  async names(handles: string[]): Promise<Record<string, string>> {
    const names: Record<string, string> = {};
    for (const handle of handles) {
      const person = this.people.get(handle);
      if (person && person.name) {
        names[handle] = person.name;
      }
    }
    return names;
  }

  async conversationWith(handles: string[]): Promise<string> {
    const sorted = [...new Set(handles)].sort();
    if (sorted.length === 1) {
      return this.dmWith(sorted);
    }
    return this.groupWith(sorted);
  }

  async enqueue(queued: QueuedMessage): Promise<string> {
    const existing = this.messages.find(
      (message) => message.idempotencyKey === queued.idempotencyKey,
    );
    if (existing) {
      return existing.id;
    }
    const message = this.newMessage(queued.conversationId, "out", queued.parts);
    message.idempotencyKey = queued.idempotencyKey;
    return message.id;
  }

  async claim(id: string | undefined): Promise<OutboundRow[]> {
    const now = this.now();
    const due = this.messages
      .filter((message) => isDue(message, now) && isClaimed(message, id))
      .sort(byNotBefore)
      .slice(0, CLAIM_LIMIT);
    for (const message of due) {
      message.status = "sending";
      message.attempts += 1;
      message.notBefore = now + CLAIM_HOLD_MS;
    }
    return due.map(outboundRowOf);
  }

  async statusOf(id: string): Promise<OutboundStatus> {
    return outboundStatusOf(this.message(id));
  }

  async outbound(id: string): Promise<Outbound> {
    const message = this.message(id);
    return {
      id: message.id,
      conversationId: message.conversationId,
      status: outboundStatusOf(message),
      deliveredId: message.deliveredId,
      lastError: message.lastError,
    };
  }

  async destination(conversationId: string): Promise<Destination> {
    const conversation = this.conversation(conversationId);
    return {
      isGroup: conversation.isGroup,
      introduced: conversation.introduced,
      handles: [...conversation.participants],
      chatId: chatIdOf(conversation),
    };
  }

  async saveChatId(conversationId: string, chatId: string): Promise<void> {
    this.conversation(conversationId).chatId = chatId;
    this.chats.set(chatId, conversationId);
  }

  async markIntroduced(conversationId: string): Promise<void> {
    this.conversation(conversationId).introduced = true;
  }

  async markSent(id: string, deliveredId: string | null, at: Date): Promise<void> {
    const message = this.message(id);
    message.status = "sent";
    message.deliveredId = deliveredId;
    message.lastError = null;
    message.notBefore = at.getTime();
  }

  async markFailed(id: string, failure: Failure): Promise<void> {
    const message = this.message(id);
    message.status = failure.retry ? "queued" : "failed";
    message.notBefore = failure.notBefore.getTime();
    message.lastError = failure.error;
  }

  private conversationForChat(event: Inbound): string {
    const known = this.chats.get(event.chatId);
    if (known !== undefined) {
      return known;
    }
    if (event.isGroup) {
      return this.addGroup(event.chatId);
    }
    const conversationId = this.dmWith([event.sender]);
    this.conversation(conversationId).chatId = event.chatId;
    this.chats.set(event.chatId, conversationId);
    return conversationId;
  }

  private dmWith(handles: string[]): string {
    const id = `dm:${handles.join(",")}`;
    if (!this.conversations.has(id)) {
      this.conversations.set(id, newConversation(id, false, handles));
    }
    return id;
  }

  private groupWith(handles: string[]): string {
    const key = handles.join(",");
    const known = this.groupsByHandles.get(key);
    if (known !== undefined) {
      return known;
    }
    const id = this.newGroup(undefined);
    this.conversation(id).participants.push(...handles);
    this.groupsByHandles.set(key, id);
    return id;
  }

  private newGroup(conversationId: string | undefined): string {
    const id = this.nextGroupId(conversationId);
    if (!this.conversations.has(id)) {
      this.conversations.set(id, newConversation(id, true, []));
    }
    return id;
  }

  private nextGroupId(conversationId: string | undefined): string {
    if (conversationId !== undefined) {
      return conversationId;
    }
    this.groupCount += 1;
    return `c${this.groupCount}`;
  }

  private newMessage(conversationId: string, direction: "in" | "out", parts: unknown) {
    const message: MemoryMessage = {
      id: this.nextMessageId(direction),
      conversationId,
      direction,
      parts,
      sender: null,
      deliveredId: null,
      status: "queued",
      idempotencyKey: null,
      attempts: 0,
      notBefore: this.now(),
      lastError: null,
      createdAt: this.now(),
      action: null,
    };
    this.messages.push(message);
    return message;
  }

  private nextMessageId(direction: "in" | "out"): string {
    if (direction === "in") {
      this.inboundCount += 1;
      return `in-${this.inboundCount}`;
    }
    this.outboundCount += 1;
    return `out-${this.outboundCount}`;
  }

  private addParticipant(conversationId: string, handle: string) {
    const conversation = this.conversation(conversationId);
    if (!conversation.participants.includes(handle)) {
      conversation.participants.push(handle);
    }
  }

  private isGroupInbound(message: MemoryMessage, handle: string): boolean {
    if (message.direction !== "in" || message.sender !== handle) {
      return false;
    }
    return this.conversation(message.conversationId).isGroup;
  }

  private delivered(deliveredId: string): MemoryMessage | undefined {
    return this.messages.find((message) => message.deliveredId === deliveredId);
  }

  private message(id: string): MemoryMessage {
    const message = this.messages.find((candidate) => candidate.id === id);
    if (!message) {
      throw new Error(`no message ${id}`);
    }
    return message;
  }

  private conversation(id: string): MemoryConversation {
    const conversation = this.conversations.get(id);
    if (!conversation) {
      throw new Error(`no conversation ${id}`);
    }
    return conversation;
  }
}

function newConversation(id: string, isGroup: boolean, handles: string[]): MemoryConversation {
  return { id, isGroup, introduced: false, chatId: null, participants: [...handles] };
}

function isInboundCopy(message: MemoryMessage, event: Inbound): boolean {
  return message.direction === "in" && message.deliveredId === event.messageId;
}

function isDue(message: MemoryMessage, now: number): boolean {
  const waiting = message.status === "queued" || message.status === "sending";
  return message.direction === "out" && waiting && message.notBefore <= now;
}

function isClaimed(message: MemoryMessage, id: string | undefined): boolean {
  if (id === undefined) {
    return true;
  }
  return message.id === id;
}

function byNotBefore(a: MemoryMessage, b: MemoryMessage): number {
  return a.notBefore - b.notBefore;
}

function outboundRowOf(message: MemoryMessage): OutboundRow {
  return {
    id: message.id,
    conversationId: message.conversationId,
    parts: message.parts as Part[],
    attempts: message.attempts,
  };
}

function outboundStatusOf(message: MemoryMessage): OutboundStatus {
  if (message.status === "received") {
    throw new Error(`message ${message.id} is not an outgoing message`);
  }
  return message.status;
}

function chatIdOf(conversation: MemoryConversation): string | undefined {
  if (conversation.chatId === null) {
    return undefined;
  }
  return conversation.chatId;
}

function clockOf(now: (() => number) | undefined): () => number {
  if (now === undefined) {
    return Date.now;
  }
  return now;
}
