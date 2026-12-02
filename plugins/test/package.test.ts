import assert from "node:assert/strict";
import { test } from "node:test";

const RUNTIME_EXPORTS = [
  "access",
  "Access",
  "ACCESS_REFRESH_MS",
  "drafts",
  "Drafts",
  "sharesAWord",
  "groups",
  "Groups",
  "Greeter",
  "INTRODUCED_LATELY_MS",
  "Memberships",
  "MEMBERSHIP_CHECK_MS",
  "Rejoin",
  "help",
  "Help",
  "intro",
  "Intro",
  "introduce",
  "names",
  "Names",
  "NAME_COMMAND",
  "MemoryAccessStore",
  "MemoryDraftStore",
  "MemoryGroupStore",
  "MemoryNameStore",
];

test("@parley/plugins: the package index loads", async () => {
  const loaded = await import("../src/index");
  assert.equal(typeof loaded, "object");
});

test("@parley/plugins: the index exports every plugin, its helpers and memory stores", async () => {
  const loaded: Record<string, unknown> = await import("../src/index");
  const missing = RUNTIME_EXPORTS.filter((name) => loaded[name] === undefined);
  assert.deepEqual(missing, []);
});
