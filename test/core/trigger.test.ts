import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_GREETINGS, TriggerUtils } from "../../src/core/utils/index.js";

test("a trigger is built from its word", () => {
  const trigger = TriggerUtils.createTrigger("parley");
  assert.equal(trigger.word, "parley");
  assert.equal(trigger.isAddressed("ok parley, status?"), true);
  assert.equal(trigger.isAddressed("parleying"), false);
  assert.equal(trigger.startsWith("hey parley bet"), true);
  assert.equal(trigger.startsWith("text parley later"), false);
  assert.equal(trigger.after("@parley, status?"), "status?");
  assert.equal(trigger.after("what now parley?"), "what now");
});

test("a trigger takes its own greetings", () => {
  const trigger = TriggerUtils.createTrigger("parley", { greetings: ["howdy"] });
  assert.equal(trigger.startsWith("howdy parley"), true);
  assert.equal(trigger.startsWith("hey parley"), false);
  assert.ok(DEFAULT_GREETINGS.includes("hey"));
});

test("trigger methods work handed around on their own", () => {
  const { isAddressed, startsWith, after } = TriggerUtils.createTrigger("mushy");
  assert.equal(isAddressed("i think mushy is down"), true);
  assert.equal(startsWith("yo mushy"), true);
  assert.equal(after("mushy help"), "help");
});
