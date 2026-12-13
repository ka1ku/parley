import type { Chat, ChatDirectory, Inbound, Part } from "../../core/index.js";
import type { GroupStore, Recorder } from "./types.js";

export const INTRODUCED_LATELY_MS = 10 * 60_000;

export type GreeterDeps = {
  groups: GroupStore;
  recorder: Recorder;
  chats: ChatDirectory;
  chat: Chat;
  now: () => number;
  introduction: Part[];
  introducedLatelyMs: number;
};

export class Greeter {
  private readonly introducedAt = new Map<string, number>();

  constructor(private readonly deps: GreeterDeps) {}

  async introduce(chatId: string, conversationId: string, key: string) {
    const last = this.introducedAt.get(chatId);
    const now = this.deps.now();
    if (last !== undefined && now - last < this.deps.introducedLatelyMs) {
      return;
    }
    this.introducedAt.set(chatId, now);
    this.deps.chats.remember(chatId, conversationId);
    await this.deps.chat.send(conversationId, key, this.deps.introduction);
  }

  knows(chatId: string): boolean {
    return this.deps.chats.has(chatId);
  }

  conversationOf(chatId: string): string | null {
    return this.deps.chats.conversationOf(chatId);
  }

  async greetNewGroup(inbound: Inbound) {
    if (this.deps.chats.has(inbound.chatId)) {
      return;
    }
    const conversationId = await this.deps.groups.conversationOfChat(inbound.chatId);
    if (conversationId !== null) {
      this.deps.chats.remember(inbound.chatId, conversationId);
      return;
    }
    const joined: Inbound = {
      ...inbound,
      messageId: `${inbound.messageId}:joined`,
      parts: [{ type: "joined" }],
    };
    const at = await this.deps.recorder.record(joined);
    if (at) {
      await this.introduce(inbound.chatId, at.conversationId, `greeting:${at.conversationId}`);
    }
  }
}
