import type { Part } from "../utils/parts.js";
import type { OutboundMessage } from "../chat/context.js";

export type SendInput = {
  conversationId?: string;
  to?: string[];
  parts: Part[];
  idempotencyKey: string;
};

export type OutboxLike = {
  send(input: SendInput): Promise<OutboundMessage>;
  drain(id?: string): Promise<void>;
};

export type FirstMessage = { isGroup: boolean };

export type Introduced = { parts: Part[]; introduced: boolean };

export type Introducer = (parts: Part[], where: FirstMessage) => Introduced;
