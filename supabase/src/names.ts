import type { NameStore, Person } from "@parley/plugins";
import { must, parleyDb, type ParleyDb, type SupabaseClientLike } from "./client";

type PersonRow = {
  name: string | null;
  asked_name_at: string | null;
  name_asks: number;
  turns_since_ask: number;
};

export class SupabaseNames implements NameStore {
  private readonly db: ParleyDb;

  constructor(client: SupabaseClientLike) {
    this.db = parleyDb(client);
  }

  async person(handle: string): Promise<Person | null> {
    const row: PersonRow | null = must(
      await this.db
        .from("people")
        .select("name, asked_name_at, name_asks, turns_since_ask")
        .eq("handle", handle)
        .maybeSingle(),
    );
    if (!row) {
      return null;
    }
    return personFrom(row);
  }

  async rememberAsking(handle: string, at: number, asks: number): Promise<void> {
    const asked = {
      handle,
      asked_name_at: new Date(at).toISOString(),
      name_asks: asks,
      turns_since_ask: 0,
    };
    must(await this.db.from("people").upsert(asked, { onConflict: "handle" }));
  }

  async countTurn(handle: string, turns: number): Promise<void> {
    const counted = { handle, turns_since_ask: turns };
    must(await this.db.from("people").upsert(counted, { onConflict: "handle" }));
  }

  async setName(handle: string, name: string, at: number): Promise<void> {
    must(
      await this.db.from("people").upsert({
        handle,
        name,
        updated_at: new Date(at).toISOString(),
      }),
    );
  }

  async learn(learned: { handle: string; name: string }[]): Promise<void> {
    const options = { onConflict: "handle", ignoreDuplicates: true };
    must(await this.db.from("people").upsert(learned, options));
  }
}

function personFrom(row: PersonRow): Person {
  return {
    name: row.name,
    askedNameAt: askedAt(row.asked_name_at),
    nameAsks: row.name_asks,
    turnsSinceAsk: row.turns_since_ask,
  };
}

function askedAt(askedNameAt: string | null): number | null {
  if (!askedNameAt) {
    return null;
  }
  return Date.parse(askedNameAt);
}
