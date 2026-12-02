import assert from "node:assert/strict";
import { test } from "node:test";
import { partsText, tag } from "../src/text/index";

const KAI = "+15550001111";

test("stored message parts read as plain text, tags as names", () => {
  const parts = [
    { type: "text", value: `${tag(KAI)} you're on yes` },
    { type: "link", value: "https://pay.test/pay/1" },
    { type: "contact" },
  ];
  assert.equal(
    partsText(parts, { [KAI]: "Kai" }),
    "Kai you're on yes https://pay.test/pay/1 [contact card]",
  );
});

test("reactions and anything unexpected still read as something", () => {
  assert.equal(partsText([{ type: "reaction", emoji: "👍", targetMessageId: "g" }]), "[reacted 👍]");
  assert.equal(partsText([{ type: "joined" }]), "[joined]");
  assert.equal(partsText("not parts"), "");
});
