export interface AccessStore {
  mode(): Promise<string>;
  allows(chatId: string, sender: string): Promise<boolean>;
}
