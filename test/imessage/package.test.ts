import assert from "node:assert/strict";
import { test } from "node:test";

test("parley/imessage: the package index loads", async () => {
  const loaded = await import("../../src/imessage/index.js");
  assert.equal(typeof loaded, "object");
});
