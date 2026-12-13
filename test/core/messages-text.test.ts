import assert from "node:assert/strict";
import { test } from "node:test";
import { PartUtils, TagUtils } from "../../src/core/utils/index.js";

const KAI = "+15550001111";

test("stored message parts read as plain text, tags as names", () => {
  const parts = [
    { type: "text", value: `${TagUtils.tag(KAI)} you're on yes` },
    { type: "link", value: "https://pay.test/pay/1" },
    { type: "contact" },
  ];
  assert.equal(
    PartUtils.partsText(parts, { [KAI]: "Kai" }),
    "Kai you're on yes https://pay.test/pay/1 [contact card]",
  );
});

test("reactions and anything unexpected still read as something", () => {
  const reaction = { type: "reaction", emoji: "👍", targetMessageId: "g" };
  assert.equal(PartUtils.partsText([reaction]), "[reacted 👍]");
  assert.equal(PartUtils.partsText([{ type: "joined" }]), "[joined]");
  assert.equal(PartUtils.partsText("not parts"), "");
});
