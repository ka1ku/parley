import type { MemoryStore, OutboundMessage, OutboxLike, SendInput } from "../core/index.js";
import { ReadOutUtils } from "./utils/read-out.js";

const NO_RECIPIENT = "send needs a conversationId or recipients";

export class RecordingOutbox implements OutboxLike {
  readonly sent: SendInput[] = [];
  private readonly receipts: OutboundMessage[] = [];

  constructor(private readonly store: MemoryStore) {}

  send = async (input: SendInput): Promise<OutboundMessage> => {
    const earlier = this.sent.findIndex((sent) => sent.idempotencyKey === input.idempotencyKey);
    if (earlier >= 0) {
      return this.receiptAt(earlier);
    }
    this.sent.push(input);
    const conversationId = await this.conversationOf(input);
    const deliveredId = `guid-${this.sent.length}`;
    const message = this.store.addSent({ conversationId, parts: input.parts, deliveredId });
    message.idempotencyKey = input.idempotencyKey;
    const receipt: OutboundMessage = {
      id: message.id,
      conversation_id: conversationId,
      status: "sent",
      provider_message_id: deliveredId,
      last_error: null,
    };
    this.receipts.push(receipt);
    return { ...receipt };
  };

  readonly drain = async (): Promise<void> => {};

  said(): string[] {
    return this.sent.filter(isToTheChat).map(ReadOutUtils.readOut);
  }

  dms(handle: string): string[] {
    return this.sent.filter((input) => isTo(input, handle)).map(ReadOutUtils.readOut);
  }

  private receiptAt(index: number): OutboundMessage {
    const receipt = this.receipts[index];
    if (receipt === undefined) {
      throw new Error(`no receipt for send ${index}`);
    }
    return { ...receipt };
  }

  private async conversationOf(input: SendInput): Promise<string> {
    if (input.conversationId !== undefined) {
      return input.conversationId;
    }
    if (input.to === undefined) {
      throw new Error(NO_RECIPIENT);
    }
    return this.store.conversationWith(input.to);
  }
}

function isToTheChat(input: SendInput): boolean {
  return !input.to;
}

function isTo(input: SendInput, handle: string): boolean {
  if (input.to === undefined) {
    return false;
  }
  return input.to.includes(handle);
}
