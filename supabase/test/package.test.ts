import assert from "node:assert/strict";
import { test } from "node:test";

const RUNTIME_EXPORTS = [
  "SupabaseAccess",
  "SupabaseDrafts",
  "SupabaseGroups",
  "SupabaseInbox",
  "SupabaseNames",
  "SupabaseOutbox",
  "SupabasePeople",
  "supabaseStores",
  "enqueue",
  "conversationWith",
  "peopleNames",
  "parleyDb",
  "must",
  "RealtimeWakeups",
  "outboxWakeup",
  "REALTIME_RETRY_MS",
];

test("@parley/supabase: the package index loads", async () => {
  const loaded = await import("../src/index");
  assert.equal(typeof loaded, "object");
});

test("@parley/supabase: the index exports every store, query and wake-up helper", async () => {
  const loaded: Record<string, unknown> = await import("../src/index");
  const missing = RUNTIME_EXPORTS.filter((name) => loaded[name] === undefined);
  assert.deepEqual(missing, []);
});

test("@parley/supabase: the testing entry exports the fake client", async () => {
  const loaded: Record<string, unknown> = await import("../src/testing/index");
  assert.equal(typeof loaded.FakeSupabase, "function");
});
