import assert from "node:assert/strict";
import { test } from "node:test";
import type { Part } from "../../src/core/index.js";
import { intro, introduce, type Introduction } from "../../src/plugins/index.js";
import { Inbounds, JO, KAI, worldWith } from "./world.js";

const DM_LINE = "add my contact and reply ok";
const DM_NAME_LINE = "add my contact and reply with your name";
const CARD: Introduction = { kind: "card", dmLine: DM_LINE, dmNameLine: DM_NAME_LINE };
const LINE: Introduction = { kind: "line", text: "save this number" };
const CONTACT: Part = { type: "contact" };
const HI: Part = { type: "text", value: "hi" };
const PAY_LINK: Part[] = [
  { type: "text", value: "pay $10.61 to lock in yes" },
  { type: "link", value: "https://pay.example.com/p/1" },
];
const NAME_QUESTION: Part = { type: "text", value: "what should i call you?", asksName: true };
const REACT_TO: Part = { type: "text", value: "thumbs up this", react: true };
const JORDAN = { name: "Jordan", address: JO };

function cardBot(card: boolean) {
  return worldWith<object>([intro({ introduction: CARD, card })]);
}

test("intro: a line introduction follows the first text, never a link or a reaction ask", () => {
  assert.deepEqual(introduce([HI], LINE, false), {
    parts: [HI, { type: "text", value: "save this number" }],
    introduced: true,
  });
  assert.deepEqual(introduce(PAY_LINK, LINE, false), { parts: PAY_LINK, introduced: false });
  assert.deepEqual(introduce([REACT_TO], LINE, true), { parts: [REACT_TO], introduced: false });
});

test("intro: a first DM gets the card and the reply line ahead of a pay link", () => {
  assert.deepEqual(introduce(PAY_LINK, CARD, false).parts, [
    CONTACT,
    { type: "text", value: DM_LINE },
    ...PAY_LINK,
  ]);
});

test("intro: a name question folds into the reply line when the DM carries a link", () => {
  const withQuestion = [...PAY_LINK, NAME_QUESTION];
  assert.deepEqual(introduce(withQuestion, CARD, false).parts, [
    CONTACT,
    { type: "text", value: DM_NAME_LINE },
    ...PAY_LINK,
  ]);
  assert.deepEqual(introduce([NAME_QUESTION], CARD, false).parts, [CONTACT, NAME_QUESTION]);
});

test("intro: something to react to stays first, the card after it", () => {
  assert.deepEqual(introduce([REACT_TO], CARD, false).parts, [
    REACT_TO,
    CONTACT,
    { type: "text", value: DM_LINE },
  ]);
  assert.deepEqual(introduce([REACT_TO], CARD, true).parts, [REACT_TO, CONTACT]);
});

test("intro: a group opens with the card, and parts that carry one count as introduced", () => {
  assert.deepEqual(introduce([HI], CARD, true), { parts: [CONTACT, HI], introduced: true });
  const carried = [HI, CONTACT];
  assert.deepEqual(introduce(carried, CARD, true), { parts: carried, introduced: true });
});

test("intro: the card command sends the card, naming the people tagged", async () => {
  const { bot, said, store } = cardBot(true);
  store.people.set(JO, { handle: JO, name: "Jordan" });
  const inbound = new Inbounds();
  await bot.handle(inbound.dm(KAI, "parley card"));
  await bot.handle(inbound.tagged(KAI, "parley contact Jordan", [JORDAN]));
  assert.deepEqual(said(), [
    "here's my contact | [contact]",
    "hey Jordan, here's my contact | [contact]",
  ]);
});

test("intro: without a card the command says so; words and texts are options", async () => {
  const world = worldWith<object>([
    intro({
      introduction: LINE,
      card: false,
      words: ["number please"],
      texts: { noCard: "no card here" },
    }),
  ]);
  const inbound = new Inbounds();
  await world.bot.handle(inbound.dm(KAI, "parley card"));
  await world.bot.handle(inbound.dm(KAI, "parley number please"));
  assert.deepEqual(world.said(), [
    "sorry, i didn't get that | save this number",
    "no card here",
  ]);
});

test("intro: only a conversation's first message is introduced", async () => {
  const { bot, said } = cardBot(true);
  const inbound = new Inbounds();
  await bot.handle(inbound.group(KAI, "parley card"));
  await bot.handle(inbound.group(KAI, "parley card"));
  assert.deepEqual(said(), ["here's my contact | [contact]", "here's my contact | [contact]"]);
});
