import assert from "node:assert/strict";
import { test } from "node:test";
import { TagUtils } from "../../src/core/utils/index.js";

const KAI = "+15550001111";
const JORDAN = "+15550002222";
const SAM = "+15550003333";

function threeTags() {
  const sam = TagUtils.tag(SAM, { [SAM]: "Sam" });
  return `${TagUtils.tag(KAI)} vs ${TagUtils.tag(JORDAN)} and ${sam}`;
}

test("untag turns tags into names and records where each mention landed", () => {
  const text = `${TagUtils.tag(KAI, { [KAI]: "Kai" })} vs ${TagUtils.tag("jo@x.com")}: 🌧️ friday`;
  assert.deepEqual(TagUtils.untag(text), {
    text: "Kai vs jo: 🌧️ friday",
    mentions: [
      { address: KAI, start: 0, length: 3 },
      { address: "jo@x.com", start: 7, length: 2 },
    ],
  });
});

test("a tag without a chosen name shows a readable handle, or what fill finds", () => {
  const text = `🎉 ${TagUtils.tag(KAI)} paid`;
  assert.equal(TagUtils.untag(text).text, "🎉 (555) 000-1111 paid");
  const named = TagUtils.untag(text, { [KAI]: "Kai" });
  assert.equal(named.text, "🎉 Kai paid");
  assert.deepEqual(
    named.mentions,
    [{ address: KAI, start: 3, length: 3 }],
    "offsets count UTF-16, like iMessage",
  );
  const mixed = `${text} ${TagUtils.tag("+1", { "+1": "A" })} ${TagUtils.tag(KAI)}`;
  assert.deepEqual(TagUtils.unnamedTags(mixed), [KAI]);
});

test("a chosen name can't smuggle tag marks, and plain text passes through", () => {
  assert.equal(TagUtils.untag(TagUtils.tag("+1", { "+1": "ab" })).text, "ab");
  assert.deepEqual(TagUtils.untag("no tags here"), { text: "no tags here", mentions: [] });
});

test("nameTags gives unnamed tags their chosen name and leaves the rest alone", () => {
  const named = TagUtils.nameTags(threeTags(), { [KAI]: "Kai", [SAM]: "Samwise" });
  assert.equal(
    TagUtils.untag(named).text,
    "Kai vs (555) 000-2222 and Sam",
    "a name already in the tag wins",
  );
  assert.deepEqual(TagUtils.unnamedTags(named), [JORDAN]);
});

test("people show as their chosen name, else a readable handle", () => {
  assert.equal(TagUtils.displayName("+17735550000", { "+17735550000": "Kai" }), "Kai");
  assert.equal(TagUtils.displayName("+17735550000"), "(773) 555-0000");
  assert.equal(TagUtils.displayName("jo@example.com"), "jo");
  assert.equal(TagUtils.displayName("+447700900000"), "+447700900000");
});
