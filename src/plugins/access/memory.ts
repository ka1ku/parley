import type { AccessStore } from "./types.js";

export class MemoryAccessStore implements AccessStore {
  currentMode = "release";
  readonly allowed = new Set<string>();

  async mode(): Promise<string> {
    return this.currentMode;
  }

  async allows(chatId: string, sender: string): Promise<boolean> {
    return this.allowed.has(sender) || this.allowed.has(chatId);
  }
}
