import type { PeopleStore } from "@parley/core";
import { must, parleyDb, type ParleyDb, type SupabaseClientLike } from "./client";

export class SupabasePeople implements PeopleStore {
  private readonly db: ParleyDb;

  constructor(client: SupabaseClientLike) {
    this.db = parleyDb(client);
  }

  names(handles: string[]): Promise<Record<string, string>> {
    return namesFrom(this.db, handles);
  }
}

export function peopleNames(
  client: SupabaseClientLike,
  handles: string[],
): Promise<Record<string, string>> {
  return namesFrom(parleyDb(client), handles);
}

async function namesFrom(db: ParleyDb, handles: string[]): Promise<Record<string, string>> {
  if (!handles.length) {
    return {};
  }
  const unique = [...new Set(handles)];
  const rows = must(
    await db
      .from("people")
      .select("handle, name")
      .in("handle", unique),
  );
  const named: Record<string, string> = {};
  for (const row of rows) {
    if (row.name !== null) {
      named[row.handle] = row.name;
    }
  }
  return named;
}
