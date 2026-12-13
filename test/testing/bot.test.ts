import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Bot,
  type Context,
  createBot,
  DEFAULT_TEXTS,
  type Gate,
  type Inbound,
  TriggerUtils,
} from "../../src/core/index.js";
import {
  FakeTransport,
  Inbounds,
  ItemUtils,
  memoryWorld,
  type MemoryWorld,
  RecordingOutbox,
} from "../../src/testing/index.js";

const [KAI, JO] = ["+15550001111", "+15550002222"];
const TRIGGER = TriggerUtils.createTrigger("parley");

type Roll = { n: number };

type Ran = { args: Roll; sender: string };

type Harness = {
  bot: Bot;
  world: MemoryWorld;
  outbox: RecordingOutbox;
  inbound: Inbounds;
  ran: Ran[];
};

function harness(): Harness {
  const world = memoryWorld();
  const outbox = new RecordingOutbox(world.store);
  const bot = createBot({ stores: coreStoresOf(world), trigger: TRIGGER, outbox });
  const roll = new RollCommand();
  bot.command({ name: "roll", usage: "roll <n>", parse: parseRoll, run: roll.run });
  bot.command({ name: "secret", words: ["secret"], groupOnly: true, run: replyShh });
  return { bot, world, outbox, inbound: new Inbounds(), ran: roll.ran };
}

test("parley bot: exact syntax runs the command with its args and the sender", async () => {
  const { bot, inbound, ran, outbox } = harness();
  await bot.handle(inbound.text(KAI, "Parley, roll 6"));
  assert.deepEqual(ran, [{ args: { n: 6 }, sender: KAI }]);
  assert.deepEqual(outbox.said(), ["rolled 6"]);
});

test("parley bot: a closed gate drops the event before it is stored or answered", async () => {
  const { bot, inbound, ran, outbox, world } = harness();
  bot.onlyWhen(new OnlyFrom(JO));
  await bot.handle(inbound.text(KAI, "parley roll 6"));
  assert.deepEqual(ran, []);
  assert.deepEqual(world.calls, []);
  await bot.handle(inbound.text(JO, "parley roll 6"));
  assert.deepEqual(outbox.said(), ["rolled 6"]);
});

test("parley bot: a malformed command gets its usage", async () => {
  const { bot, inbound, outbox } = harness();
  await bot.handle(inbound.text(KAI, "parley roll lots"));
  assert.deepEqual(outbox.said(), ["try: parley roll <n>"]);
});

test("parley bot: a group-only command said in a DM gets the group-only text", async () => {
  const { bot, inbound, outbox } = harness();
  await bot.handle(inbound.dm(KAI, "parley secret"));
  assert.deepEqual(outbox.said(), [DEFAULT_TEXTS.groupOnly]);
  assert.equal(ItemUtils.firstOf(outbox.sent, "message sent").conversationId, `dm:${KAI}`);
});

test("parley bot: a reply is keyed off the inbound message, so redelivery sends once", async () => {
  const { bot, inbound, outbox } = harness();
  const event = inbound.text(KAI, "parley roll 6");
  await bot.handle(event);
  await bot.handle(event);
  assert.match(ItemUtils.firstOf(outbox.sent, "message sent").idempotencyKey, /^reply:in-\d+:0$/);
  assert.equal(outbox.sent.length, 1);
});

test("parley bot: an addressed text nothing parses gets the not-understood text", async () => {
  const { bot, inbound, outbox } = harness();
  await bot.handle(inbound.text(KAI, "parley what's the weather"));
  await bot.handle(inbound.text(KAI, "not for the bot"));
  assert.deepEqual(outbox.said(), DEFAULT_TEXTS.notUnderstood);
});

test("parley bot: middleware runs on addressed messages before the command", async () => {
  const { bot, inbound } = harness();
  const mentions = new MentionLog();
  bot.use(mentions.record);
  await bot.handle(inbound.tagged(KAI, "parley roll 6 for Jo", [{ name: "Jo", address: JO }]));
  await bot.handle(inbound.text(JO, "not for the bot"));
  assert.deepEqual(mentions.seen, [["Jo"]]);
});

test("parley bot: the chat refuses to send text that starts with the trigger word", async () => {
  const { bot } = harness();
  await assert.rejects(bot.chat.say("c1", "k", "Parley is here"), /refusing to send/);
  await bot.chat.say("c1", "k2", "hey, it's parley");
});

test("parley bot: a reply with a link sends the link as its own part after the text", async () => {
  const { bot, inbound, outbox } = harness();
  bot.command({ name: "pay", words: ["pay"], run: replyWithLink });
  await bot.handle(inbound.text(KAI, "parley pay"));
  assert.deepEqual(ItemUtils.firstOf(outbox.sent, "message sent").parts, [
    { type: "text", value: "pay here" },
    { type: "link", value: "https://pay.test/1" },
  ]);
});

test("parley bot: start watches, timers run, a failing timer doesn't stop the others", async () => {
  const world = memoryWorld();
  const transport = new FakeTransport();
  const bot = createBot({ stores: coreStoresOf(world), trigger: TRIGGER, transport });
  const ticks = new TickLog();
  bot.every(60_000, "tick", ticks.tick);
  bot.every(60_000, "broken", brokenTimer);
  await withQuietErrors(bot);
  assert.deepEqual(ticks.seen, ["tick"]);
  assert.deepEqual(transport.calls, ["watch", "close"]);
});

class RollCommand {
  readonly ran: Ran[] = [];

  run = async (ctx: Context, args: Roll): Promise<void> => {
    this.ran.push({ args, sender: ctx.sender });
    await ctx.reply(`rolled ${args.n}`);
  };
}

class MentionLog {
  readonly seen: string[][] = [];

  record = async (ctx: Context): Promise<void> => {
    this.seen.push(ctx.mentions.map((mention) => mention.text));
  };
}

class TickLog {
  readonly seen: string[] = [];

  tick = async (): Promise<void> => {
    this.seen.push("tick");
  };
}

class OnlyFrom implements Gate {
  constructor(private readonly allowed: string) {}

  allows = async (event: Inbound) => event.sender === this.allowed;

  allowsGroup = async () => true;
}

function coreStoresOf(world: MemoryWorld) {
  return {
    inbox: world.stores.inbox,
    people: world.stores.people,
    outbox: world.stores.outbox,
  };
}

function parseRoll(rest: string): Roll | "usage" | null {
  const match = /^roll\s*(.*)$/i.exec(rest.trim());
  if (!match) {
    return null;
  }
  const n = Number(match[1]);
  if (!Number.isInteger(n) || n < 1) {
    return "usage";
  }
  return { n };
}

async function replyShh(ctx: Context): Promise<void> {
  await ctx.reply("shh");
}

async function replyWithLink(ctx: Context): Promise<void> {
  await ctx.reply("pay here", { link: "https://pay.test/1" });
}

async function brokenTimer(): Promise<void> {
  throw new Error("timer broke");
}

async function withQuietErrors(bot: Bot): Promise<void> {
  const original = console.error;
  console.error = ignore;
  try {
    await bot.start();
    await bot.stop();
  } finally {
    console.error = original;
  }
}

function ignore(): void {}
