import type {
  ActionStore,
  Inbound,
  InboxStore,
  Json,
  ReactedMessage,
  Recorded,
} from "@parley/core";
import { must, parleyDb, type ParleyDb, type SupabaseClientLike } from "./client";

type ActionRow = { action: string; data: Json };

export class SupabaseInbox implements InboxStore, ActionStore {
  private readonly db: ParleyDb;

  constructor(client: SupabaseClientLike) {
    this.db = parleyDb(client);
  }

  async record(inbound: Inbound): Promise<Recorded | null> {
    const { data, error } = await this.db.rpc("record_inbound", {
      p_chat_id: inbound.chatId,
      p_is_group: inbound.isGroup,
      p_message_id: inbound.messageId,
      p_sender_handle: inbound.sender,
      p_parts: inbound.parts,
    });
    if (error) {
      throw error;
    }
    const [row] = data;
    if (!row) {
      return null;
    }
    return { messageId: row.message_id, conversationId: row.conversation_id };
  }

  async sentParts(deliveredId: string): Promise<unknown | null> {
    const { data, error } = await this.db
      .from("messages")
      .select("parts")
      .eq("provider_message_id", deliveredId)
      .eq("direction", "out")
      .maybeSingle();
    if (error) {
      throw error;
    }
    if (!data) {
      return null;
    }
    return data.parts;
  }

  async reactedTo(deliveredId: string): Promise<ReactedMessage | null> {
    const { data, error } = await this.db
      .from("messages")
      .select("conversation_id, message_actions(action, data)")
      .eq("provider_message_id", deliveredId)
      .maybeSingle();
    if (error) {
      throw error;
    }
    if (!data) {
      return null;
    }
    return { conversationId: data.conversation_id, action: actionOf(data.message_actions) };
  }

  async lastGroupOf(handle: string): Promise<string | null> {
    const { data, error } = await this.db
      .from("messages")
      .select("conversation_id, conversations!inner(is_group)")
      .eq("direction", "in")
      .eq("sender_handle", handle)
      .eq("conversations.is_group", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      throw error;
    }
    if (!data) {
      return null;
    }
    return data.conversation_id;
  }

  async attach(messageId: string, action: string, data: Record<string, Json>): Promise<void> {
    must(
      await this.db
        .from("message_actions")
        .upsert(
          { message_id: messageId, action, data },
          { onConflict: "message_id", ignoreDuplicates: true },
        ),
    );
  }
}

function actionOf(row: ActionRow | null): ReactedMessage["action"] {
  if (!row) {
    return null;
  }
  return { name: row.action, data: row.data as Record<string, Json> };
}
