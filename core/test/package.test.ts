import assert from "node:assert/strict";
import { test } from "node:test";

test("@parley/core: the package index loads", async () => {
  const loaded = await import("../src/index");
  assert.equal(typeof loaded, "object");
});
