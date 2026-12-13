import assert from "node:assert/strict";
import { test } from "node:test";
import type { Asker, Command, Context, Plugin, TextTurn } from "../../src/core/index.js";
import {
  drafts,
  MemoryDraftStore,
  type DraftReader,
  type DraftReading,
  type DraftReadInput,
  type Drafts,
  type DraftsOptions,
  type Slots,
} from "../../src/plugins/index.js";
import { ChatUtils } from "../../src/testing/index.js";
import { Inbounds, KAI, TestClock, worldWith } from "./world.js";

type BetArgs = { side: string; amount: number };

const BET_SLOTS: Slots = {
  fields: {
    amount: { type: "number", describe: "dollars" },
    side: { type: "enum", values: ["yes", "no"], describe: "which side" },
  },
  toArgs: betArgs,
  ask: askBet,
  summary: summarizeBet,
};

const EXACT_BET = /^bet (yes|no) (\d+)$/;

class StartsDrafts implements Plugin<object> {
  readonly name = "starts drafts";

  constructor(private readonly plugin: Drafts<object>) {}

  unmatched = async (turn: TextTurn): Promise<boolean> => {
    const reading = { command: "bet", fields: {} };
    await this.plugin.begin(turn.ctx, turn.here, reading, turn.text, turn.asker);
    return true;
  };
}

class QueuedReader implements DraftReader {
  readonly inputs: DraftReadInput[] = [];

  constructor(private readonly readings: DraftReading[]) {}

  read = async (_turn: TextTurn, input: DraftReadInput): Promise<DraftReading> => {
    this.inputs.push(input);
    const next = this.readings.shift();
    if (next === undefined) {
      return "failed";
    }
    return next;
  };
}

class FailsOnceStore extends MemoryDraftStore {
  failures = 1;

  async waiting(now: number): Promise<Asker[]> {
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error("drafts table unreachable");
    }
    return super.waiting(now);
  }
}

function betArgs(fields: Record<string, unknown>): BetArgs | null {
  const { side, amount } = fields;
  if (typeof side !== "string" || typeof amount !== "number") {
    return null;
  }
  return { side, amount };
}

function askBet(fields: Record<string, unknown>): string | null {
  if (typeof fields.amount !== "number") {
    return "how much?";
  }
  return "yes or no?";
}

function summarizeBet(known: Record<string, unknown>): string | null {
  if (typeof known.amount !== "number") {
    return null;
  }
  return `$${known.amount}`;
}

function parseBet(rest: string): BetArgs | null {
  const match = rest.match(EXACT_BET);
  if (!match || match[1] === undefined || match[2] === undefined) {
    return null;
  }
  return { side: match[1], amount: Number(match[2]) };
}

async function runBet(ctx: Context, args: BetArgs) {
  return ctx.reply(`bet ${args.side} ${args.amount}`);
}

function slotsOf(cmd: Command<unknown, object>): Slots | null {
  if (cmd.name !== "bet") {
    return null;
  }
  return BET_SLOTS;
}

function draftsWorld(more: Partial<DraftsOptions<object>> = {}) {
  const store = new MemoryDraftStore();
  const plugin = drafts<object>({ store, slotsOf, ...more });
  const clock = new TestClock(Date.parse("2026-11-30T10:00:00Z"));
  const world = worldWith<object>([plugin, new StartsDrafts(plugin)], { clock });
  world.bot.command<BetArgs>({ name: "bet", parse: parseBet, run: runBet });
  return { ...world, plugin, drafts: store, inbound: new Inbounds() };
}

test("drafts: a missing detail is asked for, and plain answers fill it in", async () => {
  const { bot, said, inbound, drafts: store } = draftsWorld();
  await bot.handle(inbound.dm(KAI, "parley lets bet"));
  await bot.handle(inbound.dm(KAI, "$10"));
  await bot.handle(inbound.dm(KAI, "Yes."));
  assert.deepEqual(said(), ["how much?", "yes or no?", "bet yes 10"]);
  assert.deepEqual(store.rows, []);
});

test("drafts: never mind drops the draft with the forgotten text", async () => {
  const { bot, said, inbound, drafts: store } = draftsWorld({ texts: { forgotten: "dropped" } });
  await bot.handle(inbound.dm(KAI, "parley lets bet"));
  await bot.handle(inbound.dm(KAI, "nvm"));
  assert.deepEqual(said(), ["how much?", "dropped"]);
  assert.deepEqual(store.rows, []);
});

test("drafts: misses re-ask with a summary and a hint, then give up", async () => {
  const { bot, said, inbound, drafts: store } = draftsWorld();
  await bot.handle(inbound.dm(KAI, "parley lets bet"));
  await bot.handle(inbound.dm(KAI, "dunno"));
  await bot.handle(inbound.dm(KAI, "10"));
  await bot.handle(inbound.dm(KAI, "hmm"));
  await bot.handle(inbound.dm(KAI, "eh"));
  await bot.handle(inbound.dm(KAI, "what"));
  assert.deepEqual(said(), [
    "how much?",
    "how much? like 10",
    "yes or no?",
    "ok, $10. yes or no?",
    "ok, $10. yes or no?",
    "no problem, ask again whenever you're ready",
  ]);
  assert.deepEqual(store.rows, []);
});

test("drafts: the exact command drops the draft and runs as typed", async () => {
  const { bot, said, inbound, drafts: store } = draftsWorld();
  await bot.handle(inbound.dm(KAI, "parley lets bet"));
  await bot.handle(inbound.dm(KAI, "parley bet no 5"));
  assert.deepEqual(said(), ["how much?", "bet no 5"]);
  assert.deepEqual(store.rows, []);
});

test("drafts: an expired draft is dropped instead of answered", async () => {
  const { bot, said, inbound, clock, drafts: store } = draftsWorld({ draftMs: 60_000 });
  await bot.handle(inbound.dm(KAI, "parley lets bet"));
  await bot.handle(inbound.dm(KAI, "10"));
  clock.advance(60_000);
  await bot.handle(inbound.dm(KAI, "yes"));
  assert.deepEqual(said(), ["how much?", "yes or no?", "how much?"]);
  assert.equal(store.rows.length, 1);
  assert.deepEqual(store.rows[0]?.draft.known, {});
});

test("drafts: the reader's changes count only when the reply says them", async () => {
  const reader = new QueuedReader([
    { command: "bet", fields: { amount: 30 } },
    { command: "bet", fields: { amount: 20 } },
    { say: "say a number" },
    "quiet",
  ]);
  const { bot, said, inbound } = draftsWorld({ reader, botLabel: "parley" });
  await bot.handle(inbound.dm(KAI, "parley lets bet"));
  await bot.handle(inbound.dm(KAI, "a lot"));
  await bot.handle(inbound.dm(KAI, "make it 20 ok"));
  await bot.handle(inbound.dm(KAI, "huh"));
  await bot.handle(inbound.dm(KAI, "lol"));
  assert.deepEqual(said(), ["how much?", "how much? like 10", "yes or no?", "say a number"]);
  assert.deepEqual(reader.inputs[0], {
    text: "a lot",
    conversation: {
      turns: [
        { from: "them", text: "parley lets bet" },
        { from: "parley", text: "how much?" },
      ],
      draft: { command: "bet", known: {}, asking: "amount" },
    },
  });
});

test("drafts: a failed preload is reported and tried again on the next event", async () => {
  const store = new FailsOnceStore();
  const plugin = drafts<object>({ store, slotsOf });
  const world = worldWith<object>([plugin, new StartsDrafts(plugin)]);
  world.bot.command<BetArgs>({ name: "bet", parse: parseBet, run: runBet });
  const inbound = new Inbounds();
  await world.bot.handle(inbound.dm(KAI, "parley lets bet"));
  assert.deepEqual(world.errors, ["open drafts"]);
  assert.equal(await plugin.isAsking({ chatId: ChatUtils.dmChatOf(KAI), handle: KAI }), true);
  await plugin.reload();
  assert.equal(store.failures, 0);
  assert.equal(world.errors.length, 1);
});
