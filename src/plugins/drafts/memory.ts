import type { Asker } from "../../core/index.js";
import type { Draft, DraftStore, OpenDraft } from "./types.js";

export type MemoryDraftRow = { asker: Asker; draft: Draft; expiresAt: number };

export class MemoryDraftStore implements DraftStore {
  readonly rows: MemoryDraftRow[] = [];

  async open(asker: Asker): Promise<OpenDraft | null> {
    const row = this.rowOf(asker);
    if (!row) {
      return null;
    }
    return { draft: copyOf(row.draft), expiresAt: row.expiresAt };
  }

  async save(asker: Asker, draft: Draft, expiresAt: number): Promise<void> {
    const saved = { asker: { ...asker }, draft: copyOf(draft), expiresAt };
    const index = this.indexOf(asker);
    if (index === -1) {
      this.rows.push(saved);
      return;
    }
    this.rows[index] = saved;
  }

  async drop(asker: Asker): Promise<void> {
    const index = this.indexOf(asker);
    if (index !== -1) {
      this.rows.splice(index, 1);
    }
  }

  async waiting(now: number): Promise<Asker[]> {
    const open = this.rows.filter((row) => row.expiresAt > now);
    return open.map((row) => ({ ...row.asker }));
  }

  private rowOf(asker: Asker): MemoryDraftRow | undefined {
    return this.rows.find((row) => sameAsker(row.asker, asker));
  }

  private indexOf(asker: Asker): number {
    return this.rows.findIndex((row) => sameAsker(row.asker, asker));
  }
}

function sameAsker(a: Asker, b: Asker): boolean {
  return a.chatId === b.chatId && a.handle === b.handle;
}

function copyOf(draft: Draft): Draft {
  return JSON.parse(JSON.stringify(draft)) as Draft;
}
