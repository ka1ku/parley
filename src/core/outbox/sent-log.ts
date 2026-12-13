import type { Part } from "../utils/parts.js";
import type { Destination, OutboundRow } from "../store/types.js";
import type { Sent } from "../transport/types.js";

export type Attempt = {
  row: OutboundRow;
  destination: Destination;
  chatId: string | undefined;
  parts: Part[];
  introduced: boolean;
};

export type SentRecord = { attempt: Attempt; sent: Sent };

export type Attempted = SentRecord;

export interface SentLog {
  load(): Promise<SentRecord[]>;
  save(records: SentRecord[]): Promise<void>;
}

export class MemorySentLog implements SentLog {
  async load(): Promise<SentRecord[]> {
    return [];
  }

  async save(): Promise<void> {}
}
