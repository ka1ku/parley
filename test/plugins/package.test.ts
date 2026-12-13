import assert from "node:assert/strict";
import { test } from "node:test";

const RUNTIME_EXPORTS = [
  "access",
  "Access",
  "drafts",
  "Drafts",
  "groups",
  "Groups",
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

test("parley/plugins: the package index loads", async () => {
  const loaded = await import("../../src/plugins/index.js");
  assert.equal(typeof loaded, "object");
});

test("parley/plugins: the index exports every plugin, its helpers and memory stores", async () => {
  const loaded: Record<string, unknown> = await import("../../src/plugins/index.js");
  const missing = RUNTIME_EXPORTS.filter((name) => loaded[name] === undefined);
  assert.deepEqual(missing, []);
});
