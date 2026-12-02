import type { SupabaseClient } from "@supabase/supabase-js";
import type { ParleySchema } from "./schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SupabaseClientLike = SupabaseClient<any, any, any>;

export type ParleyDb = SupabaseClient<ParleySchema>;

export function parleyDb(client: SupabaseClientLike): ParleyDb {
  return client as ParleyDb;
}

export function must<T>({ data, error }: { data: T; error: unknown }): NonNullable<T> {
  if (error) {
    throw error;
  }
  return data as NonNullable<T>;
}
