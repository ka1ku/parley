import type { AccessStore } from "@parley/plugins";
import { must, parleyDb, type ParleyDb, type SupabaseClientLike } from "./client";

export class SupabaseAccess implements AccessStore {
  private readonly db: ParleyDb;

  constructor(client: SupabaseClientLike) {
    this.db = parleyDb(client);
  }

  async mode(): Promise<string> {
    const row = must(await this.db.from("release_mode").select("mode").eq("id", true).single());
    return row.mode;
  }

  async allows(chatId: string, sender: string): Promise<boolean> {
    const allowed = must(
      await this.db.rpc("beta_allows", { p_chat_id: chatId, p_sender: sender }),
    );
    return allowed === true;
  }
}
