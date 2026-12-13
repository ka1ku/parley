import assert from "node:assert/strict";
import { test } from "node:test";
import { ThoughtUtils, TriggerUtils } from "../../src/core/utils/index.js";

const MUSHY = TriggerUtils.createTrigger("mushy");

function thoughtsOf(text: string): string[] {
  return ThoughtUtils.thoughtsOf(text, MUSHY);
}

test("each sentence becomes its own text, without a closing period", () => {
  assert.deepEqual(thoughtsOf("hmm not sure what you mean. say mushy help and i'll show you"), [
    "hmm not sure what you mean",
    "say mushy help and i'll show you",
  ]);
  assert.deepEqual(thoughtsOf("what's up? i run the bets in here."), [
    "what's up?",
    "i run the bets in here",
  ]);
});

test("one sentence stays one text", () => {
  assert.deepEqual(thoughtsOf("no clue, but you could bet on it"), [
    "no clue, but you could bet on it",
  ]);
  assert.deepEqual(thoughtsOf("hmm..."), ["hmm..."]);
});

test("amounts, abbreviations and a sentence starting with mushy don't split", () => {
  assert.deepEqual(thoughtsOf("you'd pay $10.61 for the rams vs. the bears"), [
    "you'd pay $10.61 for the rams vs. the bears",
  ]);
  assert.deepEqual(thoughtsOf("easy. mushy runs it for you"), ["easy. mushy runs it for you"]);
});
