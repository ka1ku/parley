import type { ChatDirectory } from "./plugin.js";

export class KnownChats implements ChatDirectory {
  private readonly known = new Map<string, string>();

  conversationOf(chatId: string): string | null {
    const conversationId = this.known.get(chatId);
    if (conversationId === undefined) {
      return null;
    }
    return conversationId;
  }

  has(chatId: string): boolean {
    return this.known.has(chatId);
  }

  remember(chatId: string, conversationId: string): void {
    this.known.set(chatId, conversationId);
  }
}
