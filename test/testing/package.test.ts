import assert from "node:assert/strict";
import { test } from "node:test";

test("parley/testing: the package index loads", async () => {
  const loaded = await import("../../src/testing/index.js");
  assert.equal(typeof loaded, "object");
});
