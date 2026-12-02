import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context, MemoryPerson } from "@parley/core";
import { MemoryNameStore, names, type NameReader, type NamesOptions } from "../src/index";
import { Inbounds, JO, KAI, SAM, TestClock, worldWith } from "./world";

const DAY_MS = 24 * 60 * 60_000;
const ASK_AGAIN = ["still need a name", "what name should i use?"];
const JORDAN = { text: "Jordan", address: JO, start: 13, length: 6 };
const SAM_TAG = { text: "Sam", address: SAM, start: 20, length: 3 };
const BOT_TAG = { text: "parley bot", address: "+15550009999", start: 24, length: 10 };

class ReadsLastWord implements NameReader {
  readonly heard: string[] = [];

  nameIn = async (_ctx: Context, text: string): Promise<string | null> => {
    this.heard.push(text);
    const words = text.trim().split(/\s+/);
    const last = words.at(-1);
    if (last === undefined) {
      return null;
    }
    return last;
  };
}

function validName(wanted: string): string | null {
  const name = wanted.trim();
  if (!/^\p{L}/u.test(name) || name.length > 30 || /^parley\b/i.test(name)) {
    return null;
  }
  return name;
}

function learnedName(tagText: string): string | null {
  return validName(tagText);
}

async function replyPong(ctx: Context) {
  return ctx.reply("pong");
}

function namesWorld(people: Map<string, MemoryPerson>, more: Partial<NamesOptions<object>> = {}) {
  const plugin = names<object>({
    store: new MemoryNameStore(people),
    ask: true,
    validName,
    learnedName,
    texts: { askAgain: ASK_AGAIN },
    ...more,
  });
  const clock = new TestClock(Date.parse("2026-11-30T10:00:00Z"));
  const world = worldWith<object>([plugin], { clock });
  world.bot.command({ name: "ping", words: ["ping"], run: replyPong });
  return { ...world, plugin };
}

function nameOf(people: Map<string, MemoryPerson>, handle: string) {
  const person = people.get(handle);
  if (!person) {
    throw new Error(`no person ${handle}`);
  }
  return person.name;
}

test("names: call me saves a valid name, and a name led by the trigger is refused", async () => {
  const people = new Map<string, MemoryPerson>();
  const { bot, said } = namesWorld(people, { ask: false });
  const inbound = new Inbounds();
  await bot.handle(inbound.dm(KAI, "parley call me parley the great"));
  await bot.handle(inbound.dm(KAI, "parley call me Kai"));
  assert.deepEqual(said(), ["pick a different name", "got it, Kai"]);
  assert.equal(nameOf(people, KAI), "Kai");
});

test("names: tags teach names, never the sender's, never over an existing person", async () => {
  const people = new Map<string, MemoryPerson>([[SAM, { handle: SAM, name: "Samwise" }]]);
  const { bot } = namesWorld(people, { ask: false });
  const inbound = new Inbounds();
  const self = { text: "Kai", address: KAI, start: 7, length: 3 };
  const tags = [self, JORDAN, SAM_TAG, BOT_TAG];
  await bot.handle(inbound.tagged(KAI, "parley Kai hey Jordan Sam parley bot ping", tags));
  assert.deepEqual([...people.keys()].sort(), [JO, SAM].sort());
  assert.equal(nameOf(people, JO), "Jordan");
  assert.equal(nameOf(people, SAM), "Samwise");
});

test("names: an unnamed group member is asked privately, then again every few turns", async () => {
  const people = new Map<string, MemoryPerson>();
  const { bot, transport, said } = namesWorld(people, { turnsBetweenAsks: 2 });
  const inbound = new Inbounds();
  for (let turn = 0; turn < 5; turn += 1) {
    await bot.handle(inbound.group(KAI, "parley ping"));
  }
  const privately = transport.sends.filter((call) => !call.target.isGroup);
  assert.deepEqual(privately.map((call) => call.target.handles), [[KAI], [KAI], [KAI]]);
  assert.deepEqual(said().filter((line) => line !== "pong"), [
    "hi, what should i call you?",
    "still need a name",
    "what name should i use?",
  ]);
  assert.equal(people.get(KAI)?.nameAsks, 3);
});

test("names: a DM reply inside the window becomes the name", async () => {
  const people = new Map<string, MemoryPerson>();
  const reader = new ReadsLastWord();
  const { bot, said, clock } = namesWorld(people, { reader });
  const inbound = new Inbounds();
  await bot.handle(inbound.group(KAI, "parley ping"));
  clock.advance(DAY_MS - 1);
  await bot.handle(inbound.dm(KAI, "its Kai"));
  assert.deepEqual(reader.heard, ["its Kai"]);
  assert.equal(nameOf(people, KAI), "Kai");
  assert.equal(said().at(-1), "got it, Kai");
});

test("names: a DM after the window, or without a reader, isn't taken as a name", async () => {
  const late = new Map<string, MemoryPerson>();
  const reader = new ReadsLastWord();
  const first = namesWorld(late, { reader });
  const inbound = new Inbounds();
  await first.bot.handle(inbound.group(KAI, "parley ping"));
  first.clock.advance(DAY_MS);
  await first.bot.handle(inbound.dm(KAI, "its Kai"));
  assert.deepEqual(reader.heard, []);
  assert.equal(nameOf(late, KAI), null);
  const unread = new Map<string, MemoryPerson>();
  const second = namesWorld(unread);
  await second.bot.handle(inbound.group(KAI, "parley ping"));
  await second.bot.handle(inbound.dm(KAI, "its Kai"));
  assert.equal(nameOf(unread, KAI), null);
});

test("names: a hold or a quiet check keeps the question back", async () => {
  const people = new Map<string, MemoryPerson>();
  const held = namesWorld(people);
  held.plugin.holdWhile(alwaysTrue);
  const quiet = namesWorld(people, { quietWhile: alwaysTrue });
  const inbound = new Inbounds();
  await held.bot.handle(inbound.group(KAI, "parley ping"));
  await quiet.bot.handle(inbound.group(JO, "parley ping"));
  assert.deepEqual(held.said(), ["pong"]);
  assert.deepEqual(quiet.said(), ["pong"]);
  assert.equal(people.size, 0);
});

test("names: askAlong asks the unnamed once per call and remembers asking", async () => {
  const people = new Map<string, MemoryPerson>([[JO, { handle: JO, name: "Jordan" }]]);
  const { plugin, bot } = namesWorld(people);
  await bot.handle(new Inbounds().dm(SAM, "parley ping"));
  assert.deepEqual(await plugin.askAlongParts(KAI), [
    { type: "text", value: "also what should i call you?", asksName: true },
  ]);
  assert.equal(people.get(KAI)?.nameAsks, 1);
  assert.equal(await plugin.askAlong(JO), null);
  assert.deepEqual(await plugin.askAlongParts(JO), []);
});

test("names: with asking off nobody is asked", async () => {
  const people = new Map<string, MemoryPerson>();
  const { bot, said, plugin } = namesWorld(people, { ask: false });
  await bot.handle(new Inbounds().group(KAI, "parley ping"));
  assert.deepEqual(said(), ["pong"]);
  assert.equal(await plugin.askAlong(KAI), null);
});

async function alwaysTrue(): Promise<boolean> {
  return true;
}
