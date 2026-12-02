import type {
  Destination,
  Failure,
  Outbound,
  OutboundRow,
  OutboundStatus,
  OutboxStore,
  Part,
  QueuedMessage,
} from "@parley/core";
import { must, parleyDb, type ParleyDb, type SupabaseClientLike } from "./client";
import type { MessageInsert, MessageRow } from "./schema";

const CONVERSATION_COLUMNS =
  "is_group, card_sent, participants(handle), provider_chats(provider_chat_id)";
const OUTBOUND_COLUMNS = "id, conversation_id, status, provider_message_id, last_error";

type ClaimedRow = Pick<MessageRow, "id" | "conversation_id" | "parts" | "attempts">;

type OutboundColumns = Pick<
  MessageRow,
  "id" | "conversation_id" | "status" | "provider_message_id" | "last_error"
>;

type ConversationRow = {
  is_group: boolean;
  card_sent: boolean;
  participants: { handle: string }[];
  provider_chats: { provider_chat_id: string } | null;
};

export function enqueue(client: SupabaseClientLike, message: QueuedMessage): Promise<string> {
  return enqueueIn(parleyDb(client), message);
}

export function conversationWith(client: SupabaseClientLike, handles: string[]): Promise<string> {
  return conversationFor(parleyDb(client), handles);
}

export class SupabaseOutbox implements OutboxStore {
  private readonly db: ParleyDb;

  constructor(client: SupabaseClientLike) {
    this.db = parleyDb(client);
  }

  conversationWith(handles: string[]): Promise<string> {
    return conversationFor(this.db, handles);
  }

  enqueue(message: QueuedMessage): Promise<string> {
    return enqueueIn(this.db, message);
  }

  async claim(id: string | undefined): Promise<OutboundRow[]> {
    const rows: ClaimedRow[] = must(await this.db.rpc("claim_outbound", { p_id: id }));
    return rows.map(outboundRowOf);
  }

  async statusOf(id: string): Promise<OutboundStatus> {
    const row = must(
      await this.db
        .from("messages")
        .select("status")
        .eq("id", id)
        .single(),
    );
    return outboundStatus(id, row.status);
  }

  async outbound(id: string): Promise<Outbound> {
    const row: OutboundColumns = must(
      await this.db
        .from("messages")
        .select(OUTBOUND_COLUMNS)
        .eq("id", id)
        .single(),
    );
    return {
      id: row.id,
      conversationId: row.conversation_id,
      status: outboundStatus(id, row.status),
      deliveredId: row.provider_message_id,
      lastError: row.last_error,
    };
  }

  async destination(conversationId: string): Promise<Destination> {
    const conversation: ConversationRow = must(
      await this.db
        .from("conversations")
        .select(CONVERSATION_COLUMNS)
        .eq("id", conversationId)
        .single(),
    );
    return destinationOf(conversation);
  }

  async saveChatId(conversationId: string, chatId: string): Promise<void> {
    must(
      await this.db.from("provider_chats").upsert({
        conversation_id: conversationId,
        provider_chat_id: chatId,
      }),
    );
  }

  async markIntroduced(conversationId: string): Promise<void> {
    must(
      await this.db
        .from("conversations")
        .update({ card_sent: true })
        .eq("id", conversationId),
    );
  }

  async markSent(id: string, deliveredId: string | null, at: Date): Promise<void> {
    must(
      await this.db
        .from("messages")
        .update({
          status: "sent",
          provider_message_id: deliveredId,
          sent_at: at.toISOString(),
          last_error: null,
        })
        .eq("id", id),
    );
  }

  async markFailed(id: string, failure: Failure): Promise<void> {
    must(
      await this.db
        .from("messages")
        .update({
          status: failure.retry ? "queued" : "failed",
          not_before: failure.notBefore.toISOString(),
          last_error: failure.error,
        })
        .eq("id", id),
    );
  }
}

function outboundRowOf(row: ClaimedRow): OutboundRow {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    parts: row.parts as Part[],
    attempts: row.attempts,
  };
}

function outboundStatus(id: string, status: MessageRow["status"]): OutboundStatus {
  if (status === "received" || status === "delivered") {
    throw new Error(`message ${id} has status ${status}, which no outgoing message gets`);
  }
  return status;
}

function destinationOf(conversation: ConversationRow): Destination {
  return {
    isGroup: conversation.is_group,
    introduced: conversation.card_sent,
    handles: conversation.participants.map((participant) => participant.handle),
    chatId: knownChatId(conversation),
  };
}

function knownChatId(conversation: ConversationRow): string | undefined {
  if (conversation.provider_chats === null) {
    return undefined;
  }
  return conversation.provider_chats.provider_chat_id;
}

async function conversationFor(db: ParleyDb, handles: string[]): Promise<string> {
  return must(await db.rpc("conversation_for", { p_handles: handles }));
}

async function enqueueIn(db: ParleyDb, message: QueuedMessage): Promise<string> {
  const row: MessageInsert = {
    conversation_id: message.conversationId,
    direction: "out",
    parts: message.parts,
    status: "queued",
    idempotency_key: message.idempotencyKey,
  };
  must(
    await db
      .from("messages")
      .upsert(row, { onConflict: "idempotency_key", ignoreDuplicates: true }),
  );
  const queued = must(
    await db
      .from("messages")
      .select("id")
      .eq("idempotency_key", message.idempotencyKey)
      .single(),
  );
  return queued.id;
}
