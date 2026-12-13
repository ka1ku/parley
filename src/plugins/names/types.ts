import type { Asker, Context } from "../../core/index.js";

export type Person = {
  name: string | null;
  askedNameAt: number | null;
  nameAsks: number;
  turnsSinceAsk: number;
};

export interface NameStore {
  person(handle: string): Promise<Person | null>;
  rememberAsking(handle: string, at: number, asks: number): Promise<void>;
  countTurn(handle: string, turns: number): Promise<void>;
  setName(handle: string, name: string, at: number): Promise<void>;
  learn(names: { handle: string; name: string }[]): Promise<void>;
}

export interface NameReader {
  nameIn(ctx: Context, text: string): Promise<string | null>;
}

export type NameHold = (handle: string) => Promise<boolean>;

export type QuietWhile = (asker: Asker) => Promise<boolean>;

export type NameTexts = {
  askDm: string;
  askAgain: string[];
  askAlong: string;
  pickAnother: string;
  got(name: string): string;
};
