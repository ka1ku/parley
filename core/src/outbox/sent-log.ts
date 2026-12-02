import type { Part } from "../text/parts";
import type { Destination, OutboundRow } from "../store/types";
import type { Sent } from "../transport/types";

export type SentRecord = {
  attempt: {
    row: { id: string; conversation_id: string; parts: unknown; attempts: number };
    conversation: {
      is_group: boolean;
      card_sent: boolean;
      participants: { handle: string }[];
      provider_chats: { provider_chat_id: string } | null;
    };
    chatId: string | undefined;
    parts: Part[];
    introduced: boolean;
  };
  sent: Sent;
};

export interface SentLog {
  load(): Promise<SentRecord[]>;
  save(records: SentRecord[]): Promise<void>;
}

export class MemorySentLog implements SentLog {
  async load(): Promise<SentRecord[]> {
    return [];
  }

  async save(): Promise<void> {}
}

export type Attempt = {
  row: OutboundRow;
  destination: Destination;
  chatId: string | undefined;
  parts: Part[];
  introduced: boolean;
};

export type Attempted = { attempt: Attempt; sent: Sent };

export function toSentRecord({ attempt, sent }: Attempted): SentRecord {
  const { row, destination } = attempt;
  return {
    attempt: {
      row: {
        id: row.id,
        conversation_id: row.conversationId,
        parts: row.parts,
        attempts: row.attempts,
      },
      conversation: {
        is_group: destination.isGroup,
        card_sent: destination.introduced,
        participants: destination.handles.map((handle) => ({ handle })),
        provider_chats: providerChatOf(destination.chatId),
      },
      chatId: attempt.chatId,
      parts: attempt.parts,
      introduced: attempt.introduced,
    },
    sent,
  };
}

export function fromSentRecord({ attempt, sent }: SentRecord): Attempted {
  const { row, conversation } = attempt;
  return {
    attempt: {
      row: {
        id: row.id,
        conversationId: row.conversation_id,
        parts: row.parts as Part[],
        attempts: row.attempts,
      },
      destination: {
        isGroup: conversation.is_group,
        introduced: conversation.card_sent,
        handles: conversation.participants.map((participant) => participant.handle),
        chatId: knownChatId(conversation.provider_chats),
      },
      chatId: attempt.chatId,
      parts: attempt.parts,
      introduced: attempt.introduced,
    },
    sent,
  };
}

function providerChatOf(chatId: string | undefined): { provider_chat_id: string } | null {
  if (chatId === undefined) {
    return null;
  }
  return { provider_chat_id: chatId };
}

function knownChatId(providerChat: { provider_chat_id: string } | null): string | undefined {
  if (providerChat === null) {
    return undefined;
  }
  return providerChat.provider_chat_id;
}
