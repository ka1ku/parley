import assert from "node:assert/strict";
import { test } from "node:test";
import { type Context, createBot, type Part, TriggerUtils } from "../../src/core/index.js";
import {
  ChatUtils,
  DEFAULT_GROUP_CHAT,
  FakeTransport,
  Inbounds,
  ItemUtils,
  memoryWorld,
  ReadOutUtils,
  recordCalls,
  RecordingOutbox,
  TestClock,
} from "../../src/testing/index.js";

const [KAI, JO] = ["+15550001111", "+15550002222"];
const PAY: Part[] = [
  { type: "text", value: "pay here" },
  { type: "pause", ms: 1000 },
  { type: "link", value: "https://pay.test/1" },
  { type: "contact" },
];

test("testing kit: a memory world seeds the default group and the given people", async () => {
  const world = memoryWorld({ people: [{ handle: KAI, name: "Kai" }], groups: { g2: "c9" } });
  assert.equal(world.store.conversationOfChat(DEFAULT_GROUP_CHAT), "c1");
  assert.equal(world.store.conversationOfChat("g2"), "c9");
  assert.deepEqual(await world.stores.people.names([KAI, JO]), { [KAI]: "Kai" });
  assert.equal((await world.names.person(KAI))?.name, "Kai", "names share the people rows");
});

test("testing kit: every store call in a memory world is logged by store and method", async () => {
  const world = memoryWorld();
  await world.stores.inbox.record(new Inbounds().text(KAI, "hi"));
  await world.stores.drafts.waiting(0);
  await world.stores.groups.conversationOfChat(DEFAULT_GROUP_CHAT);
  await world.stores.access.mode();
  assert.deepEqual(world.calls, [
    "core.record",
    "drafts.waiting",
    "groups.conversationOfChat",
    "access.mode",
  ]);
});

test("testing kit: recorded calls still run on the real object", () => {
  const log: string[] = [];
  const clock = recordCalls(new TestClock(5), "clock", log);
  clock.advance(10);
  assert.equal(clock.read(), 15);
  assert.deepEqual(log, ["clock.advance", "clock.read"]);
});

test("testing kit: the recording outbox dedupes on the key and records the send", async () => {
  const world = memoryWorld();
  const outbox = new RecordingOutbox(world.store);
  const first = await outbox.send({ conversationId: "c1", parts: PAY, idempotencyKey: "k" });
  const again = await outbox.send({ conversationId: "c1", parts: PAY, idempotencyKey: "k" });
  await outbox.send({ to: [KAI], parts: PAY, idempotencyKey: "dm" });
  assert.deepEqual(again, first);
  assert.equal(first.provider_message_id, "guid-1");
  assert.deepEqual(outbox.said(), ["pay here | https://pay.test/1 | [contact]"]);
  assert.equal(outbox.dms(KAI).length, 1);
  assert.equal((await world.store.reactedTo("guid-1"))?.conversationId, "c1");
});

test("testing kit: inbounds number their messages and build reactions and tags", () => {
  const inbound = new Inbounds();
  const text = inbound.text(KAI, "hi");
  const reaction = inbound.reaction(JO, "guid-1", "dislike", true);
  const tagged = inbound.tagged(KAI, "hi @Jo", [{ name: "Jo", address: JO }]);
  assert.equal(text.messageId, "in-guid-1");
  assert.equal(text.chatId, DEFAULT_GROUP_CHAT);
  assert.deepEqual(reaction.parts, [
    { type: "reaction-removed", emoji: "👎", targetMessageId: "guid-1" },
  ]);
  assert.deepEqual(tagged.parts, [
    { type: "text", value: "hi @Jo", mentions: [{ address: JO, text: "Jo" }] },
  ]);
  assert.deepEqual(inbound.dm(KAI, "yo").chatId, ChatUtils.dmChatOf(KAI));
  assert.equal(new Inbounds({ chatId: "g2" }).group(KAI, "yo").chatId, "g2");
});

test("testing kit: the fake transport records sends, fails on demand, emits events", async () => {
  const transport = new FakeTransport({ capabilities: { mentions: false } });
  const events: string[] = [];
  await transport.watch((event) => events.push(event.messageId));
  transport.emit(new Inbounds().text(KAI, "hi"));
  transport.failNext(new Error("down"));
  const target = { handles: [KAI], isGroup: false };
  await assert.rejects(transport.send(target, PAY), /down/);
  const sent = await transport.send(target, PAY);
  assert.deepEqual(events, ["in-guid-1"]);
  assert.deepEqual(sent, { chatId: ChatUtils.dmChatOf(KAI), messageId: "guid-2" });
  assert.equal(transport.capabilities.mentions, false);
  assert.equal(transport.capabilities.reactions, true);
  transport.setMembership("g", true, [KAI]);
  assert.deepEqual(await transport.memberships(), [{ chatId: "g", joined: true, members: [KAI] }]);
  assert.deepEqual(transport.calls.slice(0, 2), ["watch", `send ${ChatUtils.dmChatOf(KAI)}`]);
});

test("testing kit: a bot over a memory world answers through the fake transport", async () => {
  const world = memoryWorld();
  const transport = new FakeTransport();
  const bot = createBot({
    stores: { inbox: world.stores.inbox, people: world.stores.people, outbox: world.stores.outbox },
    trigger: TriggerUtils.createTrigger("parley"),
    transport,
  });
  bot.command({ name: "ping", words: ["ping"], run: replyPong });
  await bot.start();
  transport.emit(new Inbounds().text(KAI, "parley ping"));
  await waitForSends(transport, 1);
  assert.deepEqual(transport.said(), ["pong"]);
  await bot.stop();
});

test("testing kit: read-out skips pauses and first-of names what is missing", () => {
  assert.equal(ReadOutUtils.readOut({ parts: PAY, idempotencyKey: "k" }), "pay here | https://pay.test/1 | [contact]");
  assert.equal(ItemUtils.firstOf([1, 2], "number"), 1);
  assert.throws(() => ItemUtils.firstOf([], "pay link"), /no pay link/);
});

async function replyPong(ctx: Context): Promise<void> {
  await ctx.reply("pong");
}

async function waitForSends(transport: FakeTransport, count: number): Promise<void> {
  for (let tries = 0; tries < 50; tries += 1) {
    if (transport.sends.length >= count) {
      return;
    }
    await transport.tick();
  }
}
