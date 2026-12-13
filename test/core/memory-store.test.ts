import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryStore, type Inbound } from "../../src/core/index.js";

const KAI = "+15550001111";
const JORDAN = "+15550002222";
const GROUP = "any;+;group1";

function text(chatId: string, sender: string, messageId: string, isGroup = true): Inbound {
  return { chatId, isGroup, messageId, sender, parts: [{ type: "text", value: "mushy hi" }] };
}

class Clock {
  now = 0;

  read = () => {
    return this.now;
  };
}

test("the memory store records each inbound once, one conversation per chat", async () => {
  const store = new MemoryStore();
  const first = await store.record(text(GROUP, KAI, "g1"));
  const again = await store.record(text(GROUP, KAI, "g1"));
  const second = await store.record(text(GROUP, JORDAN, "g2"));
  const dm = await store.record(text(`any;-;${KAI}`, KAI, "g3", false));
  assert.deepEqual(first, { messageId: "in-1", conversationId: "c1" });
  assert.equal(again, null);
  assert.deepEqual(second, { messageId: "in-2", conversationId: "c1" });
  assert.deepEqual(dm, { messageId: "in-3", conversationId: `dm:${KAI}` });
  assert.equal(store.conversationOfChat(GROUP), "c1");
  assert.deepEqual(store.conversations.get("c1")?.participants, [KAI, JORDAN]);
  assert.equal(await store.lastGroupOf(KAI), "c1");
  assert.equal(await store.lastGroupOf("+15550009999"), null);
});

test("the memory store finds sent texts and reacted-to messages by delivered id", async () => {
  const store = new MemoryStore();
  const group = store.addGroup(GROUP);
  const sent = store.addSent({
    conversationId: group,
    parts: [{ type: "text", value: "who's in" }],
    deliveredId: "guid-1",
  });
  await store.attach(sent.id, "game.react", { game: "g" });
  await store.attach(sent.id, "other", {});
  await store.record(text(GROUP, KAI, "g9"));
  assert.deepEqual(await store.sentParts("guid-1"), [{ type: "text", value: "who's in" }]);
  assert.equal(await store.sentParts("g9"), null);
  assert.deepEqual(await store.reactedTo("guid-1"), {
    conversationId: group,
    action: { name: "game.react", data: { game: "g" } },
  });
  assert.deepEqual(await store.reactedTo("g9"), { conversationId: group, action: null });
  assert.equal(await store.reactedTo("nope"), null);
});

test("the memory store queues and claims outgoing messages like the outbox table", async () => {
  const clock = new Clock();
  const store = new MemoryStore({ now: clock.read });
  const dm = await store.conversationWith([KAI]);
  const group = await store.conversationWith([JORDAN, KAI]);
  assert.equal(dm, `dm:${KAI}`);
  assert.equal(group, "c1");
  assert.equal(await store.conversationWith([KAI, JORDAN]), "c1");
  const parts = [{ type: "text" as const, value: "hey" }];
  const id = await store.enqueue({ conversationId: dm, parts, idempotencyKey: "k1" });
  assert.equal(await store.enqueue({ conversationId: dm, parts, idempotencyKey: "k1" }), id);
  const claimed = await store.claim(undefined);
  assert.deepEqual(claimed, [{ id, conversationId: dm, parts, attempts: 1 }]);
  assert.deepEqual(await store.claim(undefined), [], "a claimed row waits two minutes");
  assert.equal(await store.statusOf(id), "sending");
  await store.markFailed(id, { retry: true, notBefore: new Date(10), error: "down" });
  clock.now = 10;
  assert.equal((await store.claim(id)).length, 1);
  await store.markSent(id, "guid-7", new Date(20));
  assert.deepEqual(await store.outbound(id), {
    id,
    conversationId: dm,
    status: "sent",
    deliveredId: "guid-7",
    lastError: null,
  });
  assert.deepEqual(await store.destination(dm), {
    isGroup: false,
    introduced: false,
    handles: [KAI],
    chatId: undefined,
  });
});
