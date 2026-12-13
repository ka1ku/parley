import type { Inbound, Recorded } from "../../core/index.js";

export interface GroupStore {
  conversationOfChat(chatId: string): Promise<string | null>;
  syncMembers(chatId: string, handles: string[]): Promise<void>;
  markRemoved(chatId: string): Promise<void>;
  markBack(chatId: string): Promise<void>;
  groupConversation(chatId: string): Promise<string>;
  removedChats(): Promise<string[]>;
}

export interface Recorder {
  record(event: Inbound): Promise<Recorded | null>;
}

export type GroupCheck = (chatId: string, members: string[]) => Promise<boolean>;
