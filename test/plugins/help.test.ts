import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context } from "../../src/core/index.js";
import { help, type HelpOptions } from "../../src/plugins/index.js";
import { Inbounds, KAI, TestClock, worldWith } from "./world.js";

const TEN_MINUTES = 10 * 60_000;

async function replyPong(ctx: Context) {
  return ctx.reply("pong");
}

function helpWorld(more: HelpOptions<object> = {}) {
  const clock = new TestClock(Date.parse("2026-11-30T10:00:00Z"));
  const plugin = help<object>(more);
  const world = worldWith<object>([plugin], { clock });
  const ping = { name: "ping", words: ["ping"], help: "say ping to check", run: replyPong };
  world.bot.command(ping);
  return { ...world, plugin, inbound: new Inbounds() };
}

test("help: without notes help says the no-notes line", async () => {
  const { bot, said, inbound } = helpWorld();
  await bot.handle(inbound.dm(KAI, "parley help"));
  assert.deepEqual(said(), ["ask me for help anytime"]);
});

test("help: notes come after the lead line, one per line, in one text", async () => {
  const options = { texts: { lead: "try" }, helpWords: ["commands"] };
  const { bot, plugin, said, inbound } = helpWorld(options);
  bot.note("parley ping");
  bot.note("parley help");
  await bot.handle(inbound.dm(KAI, "parley commands"));
  assert.deepEqual(said(), ["try\nparley ping\nparley help"]);
  assert.deepEqual(plugin.lines(), ["try\nparley ping\nparley help"]);
});

test("help: a bare hello gets the first command's help line, once per window", async () => {
  const { bot, plugin, said, clock, inbound } = helpWorld({ helloEveryMs: TEN_MINUTES });
  assert.equal(plugin.shortHelp(), "say ping to check");
  await bot.handle(inbound.dm(KAI, "parley"));
  await bot.handle(inbound.dm(KAI, "hey parley"));
  clock.advance(TEN_MINUTES);
  await bot.handle(inbound.dm(KAI, "parley"));
  assert.deepEqual(said(), ["hi, say ping to check", "hi, say ping to check"]);
});
