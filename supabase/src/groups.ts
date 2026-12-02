import type { GroupStore } from "@parley/plugins";
import { must, parleyDb, type ParleyDb, type SupabaseClientLike } from "./client";

export class SupabaseGroups implements GroupStore {
  private readonly db: ParleyDb;

  constructor(client: SupabaseClientLike) {
    this.db = parleyDb(client);
  }

  async conversationOfChat(chatId: string): Promise<string | null> {
    const { data, error } = await this.db
      .from("provider_chats")
      .select("conversation_id")
      .eq("provider_chat_id", chatId)
      .maybeSingle();
    if (error) {
      throw error;
    }
    if (!data) {
      return null;
    }
    return data.conversation_id;
  }

  async syncMembers(chatId: string, handles: string[]): Promise<void> {
    const { error } = await this.db.rpc("sync_group_members", {
      p_chat_id: chatId,
      p_handles: handles,
    });
    if (error) {
      throw error;
    }
  }

  async markRemoved(chatId: string): Promise<void> {
    must(await this.db.rpc("mushy_removed", { p_chat_id: chatId }));
  }

  async markBack(chatId: string): Promise<void> {
    must(await this.db.rpc("mushy_back", { p_chat_id: chatId }));
  }

  async groupConversation(chatId: string): Promise<string> {
    return must(await this.db.rpc("group_conversation", { p_chat_id: chatId }));
  }

  async removedChats(): Promise<string[]> {
    const { data, error } = await this.db.rpc("removed_chats");
    if (error) {
      throw error;
    }
    if (!data) {
      return [];
    }
    return data;
  }
}
