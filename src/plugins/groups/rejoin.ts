import type { Greeter } from "./greeter.js";
import type { GroupStore } from "./types.js";

export class Rejoin {
  constructor(
    private readonly groups: GroupStore,
    private readonly greeter: Greeter,
  ) {}

  async markRemoved(chatId: string) {
    await this.groups.markRemoved(chatId);
  }

  async welcome(chatId: string, key: string) {
    await this.groups.markBack(chatId);
    const conversationId = await this.groups.groupConversation(chatId);
    await this.greeter.introduce(chatId, conversationId, key);
  }

  async removedChats(): Promise<string[]> {
    return this.groups.removedChats();
  }
}
