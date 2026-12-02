import assert from "node:assert/strict";
import { test } from "node:test";
import { displayName, nameTags, tag, unnamedTags, untag } from "../src/text/index";

const KAI = "+15550001111";
const JORDAN = "+15550002222";
const SAM = "+15550003333";

function threeTags() {
  const sam = tag(SAM, { [SAM]: "Sam" });
  return `${tag(KAI)} vs ${tag(JORDAN)} and ${sam}`;
}

test("untag turns tags into names and records where each mention landed", () => {
  const text = `${tag(KAI, { [KAI]: "Kai" })} vs ${tag("jo@x.com")}: 🌧️ friday`;
  assert.deepEqual(untag(text), {
    text: "Kai vs jo: 🌧️ friday",
    mentions: [
      { address: KAI, start: 0, length: 3 },
      { address: "jo@x.com", start: 7, length: 2 },
    ],
  });
});

test("a tag without a chosen name shows a readable handle, or what fill finds", () => {
  const text = `🎉 ${tag(KAI)} paid`;
  assert.equal(untag(text).text, "🎉 (555) 000-1111 paid");
  const named = untag(text, { [KAI]: "Kai" });
  assert.equal(named.text, "🎉 Kai paid");
  assert.deepEqual(
    named.mentions,
    [{ address: KAI, start: 3, length: 3 }],
    "offsets count UTF-16, like iMessage",
  );
  const mixed = `${text} ${tag("+1", { "+1": "A" })} ${tag(KAI)}`;
  assert.deepEqual(unnamedTags(mixed), [KAI]);
});

test("a chosen name can't smuggle tag marks, and plain text passes through", () => {
  assert.equal(untag(tag("+1", { "+1": "ab" })).text, "ab");
  assert.deepEqual(untag("no tags here"), { text: "no tags here", mentions: [] });
});

test("nameTags gives unnamed tags their chosen name and leaves the rest alone", () => {
  const named = nameTags(threeTags(), { [KAI]: "Kai", [SAM]: "Samwise" });
  assert.equal(
    untag(named).text,
    "Kai vs (555) 000-2222 and Sam",
    "a name already in the tag wins",
  );
  assert.deepEqual(unnamedTags(named), [JORDAN]);
});

test("people show as their chosen name, else a readable handle", () => {
  assert.equal(displayName("+17735550000", { "+17735550000": "Kai" }), "Kai");
  assert.equal(displayName("+17735550000"), "(773) 555-0000");
  assert.equal(displayName("jo@example.com"), "jo");
  assert.equal(displayName("+447700900000"), "+447700900000");
});
