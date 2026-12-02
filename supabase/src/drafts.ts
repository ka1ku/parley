import type { Asker, Json } from "@parley/core";
import type { Draft, DraftStore, OpenDraft } from "@parley/plugins";
import { must, parleyDb, type ParleyDb, type SupabaseClientLike } from "./client";

export class SupabaseDrafts implements DraftStore {
  private readonly db: ParleyDb;

  constructor(client: SupabaseClientLike) {
    this.db = parleyDb(client);
  }

  async open(asker: Asker): Promise<OpenDraft | null> {
    const row = must(
      await this.db
        .from("follow_ups")
        .select("data, expires_at")
        .eq("chat_id", asker.chatId)
        .eq("handle", asker.handle)
        .maybeSingle(),
    );
    if (!row) {
      return null;
    }
    return { draft: row.data as unknown as Draft, expiresAt: Date.parse(row.expires_at) };
  }

  async save(asker: Asker, draft: Draft, expiresAt: number): Promise<void> {
    const row = {
      chat_id: asker.chatId,
      handle: asker.handle,
      data: draft as unknown as Json,
      expires_at: new Date(expiresAt).toISOString(),
    };
    must(await this.db.from("follow_ups").upsert(row, { onConflict: "chat_id,handle" }));
  }

  async drop(asker: Asker): Promise<void> {
    must(
      await this.db
        .from("follow_ups")
        .delete()
        .eq("chat_id", asker.chatId)
        .eq("handle", asker.handle),
    );
  }

  async waiting(now: number): Promise<Asker[]> {
    const rows = must(
      await this.db
        .from("follow_ups")
        .select("chat_id, handle")
        .gt("expires_at", new Date(now).toISOString()),
    );
    return rows.map((row) => ({ chatId: row.chat_id, handle: row.handle }));
  }
}
