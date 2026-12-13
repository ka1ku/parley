import type { Asker, Input, TextTurn } from "../../core/index.js";

export type Field =
  | { type: "string"; describe: string }
  | { type: "number"; describe: string }
  | { type: "enum"; values: readonly string[]; describe: string };

export type Slots = {
  fields?: Record<string, Field>;
  toArgs(fields: Record<string, unknown>, input: Input): unknown | null;
  ask?(fields: Record<string, unknown>, input: Input): string | null;
  summary?(fields: Record<string, unknown>): string | null;
};

export type Turn = { from: string; text: string };

export type Draft = {
  command: string;
  known: Record<string, unknown>;
  asking: string;
  question: string;
  turns: Turn[];
  misses: number;
};

export type DraftSummary = { command: string; known: Record<string, unknown>; asking: string };

export type SlotReading = { command: string; fields: Record<string, unknown> };

export type DraftReading =
  | SlotReading
  | { say: string }
  | "quiet"
  | "none"
  | "unclear"
  | "failed";

export type DraftReadInput = {
  text: string;
  conversation: { turns: Turn[]; draft: DraftSummary };
};

export interface DraftReader {
  read(turn: TextTurn, input: DraftReadInput): Promise<DraftReading>;
}

export type OpenDraft = { draft: Draft; expiresAt: number };

export interface DraftStore {
  open(asker: Asker): Promise<OpenDraft | null>;
  save(asker: Asker, draft: Draft, expiresAt: number): Promise<void>;
  drop(asker: Asker): Promise<void>;
  waiting(now: number): Promise<Asker[]>;
}

export type DraftTexts = {
  notCaught: string;
  forgotten: string;
  gaveUp: string;
  numberHint: string;
  exampleMarker: string;
  stillNeeded(summary: string, ask: string): string;
};

export type DraftPatterns = { neverMind: RegExp; amount: RegExp; numberWord: RegExp };
