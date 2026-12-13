import type { MemoryPerson } from "../../core/index.js";
import type { NameStore, Person } from "./types.js";

type Learned = { handle: string; name: string };

export class MemoryNameStore implements NameStore {
  constructor(readonly people: Map<string, MemoryPerson>) {}

  async person(handle: string): Promise<Person | null> {
    const row = this.people.get(handle);
    if (!row) {
      return null;
    }
    return personFrom(row);
  }

  async rememberAsking(handle: string, at: number, asks: number): Promise<void> {
    const row = this.rowFor(handle);
    row.askedNameAt = at;
    row.nameAsks = asks;
    row.turnsSinceAsk = 0;
  }

  async countTurn(handle: string, turns: number): Promise<void> {
    this.rowFor(handle).turnsSinceAsk = turns;
  }

  async setName(handle: string, name: string, at: number): Promise<void> {
    const row = this.rowFor(handle);
    row.name = name;
    row.namedAt = at;
  }

  async learn(names: Learned[]): Promise<void> {
    for (const learned of names) {
      if (!this.people.has(learned.handle)) {
        this.people.set(learned.handle, { handle: learned.handle, name: learned.name });
      }
    }
  }

  private rowFor(handle: string): MemoryPerson {
    const existing = this.people.get(handle);
    if (existing) {
      return existing;
    }
    const created: MemoryPerson = { handle, name: null };
    this.people.set(handle, created);
    return created;
  }
}

function personFrom(row: MemoryPerson): Person {
  return {
    name: row.name,
    askedNameAt: askedAtOf(row.askedNameAt),
    nameAsks: countOf(row.nameAsks),
    turnsSinceAsk: countOf(row.turnsSinceAsk),
  };
}

function askedAtOf(value: unknown): number | null {
  if (typeof value !== "number") {
    return null;
  }
  return value;
}

function countOf(value: unknown): number {
  if (typeof value !== "number") {
    return 0;
  }
  return value;
}
