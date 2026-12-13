import type { MemoryStore } from "../../core/index.js";
import type { GroupStore } from "./types.js";

export type SyncedMembers = { chatId: string; handles: string[] };

export class MemoryGroupStore implements GroupStore {
  readonly synced: SyncedMembers[] = [];
  readonly removed = new Set<string>();

  constructor(private readonly core: MemoryStore) {}

  async conversationOfChat(chatId: string): Promise<string | null> {
    return this.core.conversationOfChat(chatId);
  }

  async syncMembers(chatId: string, handles: string[]): Promise<void> {
    this.synced.push({ chatId, handles: [...handles] });
  }

  async markRemoved(chatId: string): Promise<void> {
    this.removed.add(chatId);
  }

  async markBack(chatId: string): Promise<void> {
    this.removed.delete(chatId);
  }

  async groupConversation(chatId: string): Promise<string> {
    const known = this.core.conversationOfChat(chatId);
    if (known !== null) {
      return known;
    }
    return this.core.addGroup(chatId);
  }

  async removedChats(): Promise<string[]> {
    return [...this.removed];
  }
}
