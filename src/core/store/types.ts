import type { Json } from "../utils/json.js";
import type { Part } from "../utils/parts.js";
import type { Inbound } from "../transport/types.js";

export type Recorded = { messageId: string; conversationId: string };

export type ReactedMessage = {
  conversationId: string;
  action: { name: string; data: Record<string, Json> } | null;
};

export interface InboxStore {
  record(event: Inbound): Promise<Recorded | null>;
  sentParts(deliveredId: string): Promise<unknown | null>;
  reactedTo(deliveredId: string): Promise<ReactedMessage | null>;
  lastGroupOf(handle: string): Promise<string | null>;
}

export interface ActionStore {
  attach(messageId: string, action: string, data: Record<string, Json>): Promise<void>;
}

export interface PeopleStore {
  names(handles: string[]): Promise<Record<string, string>>;
}

export type OutboundStatus = "queued" | "sending" | "sent" | "failed";

export type Outbound = {
  id: string;
  conversationId: string;
  status: OutboundStatus;
  deliveredId: string | null;
  lastError: string | null;
};

export type QueuedMessage = { conversationId: string; parts: Part[]; idempotencyKey: string };

export type OutboundRow = {
  id: string;
  conversationId: string;
  parts: Part[];
  attempts: number;
};

export type Destination = {
  isGroup: boolean;
  introduced: boolean;
  handles: string[];
  chatId: string | undefined;
};

export type Failure = { retry: boolean; notBefore: Date; error: string };

export interface OutboxStore {
  conversationWith(handles: string[]): Promise<string>;
  enqueue(message: QueuedMessage): Promise<string>;
  claim(id: string | undefined): Promise<OutboundRow[]>;
  statusOf(id: string): Promise<OutboundStatus>;
  outbound(id: string): Promise<Outbound>;
  destination(conversationId: string): Promise<Destination>;
  saveChatId(conversationId: string, chatId: string): Promise<void>;
  markIntroduced(conversationId: string): Promise<void>;
  markSent(id: string, deliveredId: string | null, at: Date): Promise<void>;
  markFailed(id: string, failure: Failure): Promise<void>;
}

export type CoreStore = InboxStore & ActionStore & PeopleStore & OutboxStore;

export type CoreStores = {
  inbox: InboxStore & ActionStore;
  people: PeopleStore;
  outbox: OutboxStore;
};
