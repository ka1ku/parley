import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createReporter,
  Outbox,
  SendError,
  type FirstMessage,
  type Introduced,
  type Part,
  type Sender,
  type Sent,
  type Target,
} from "@parley/core";
import { conversationWith, enqueue, SupabaseOutbox } from "../src/index";
import { FakeSupabase } from "../src/testing/index";

const KAI = "+15550001111";
const KAI_CHAT = `any;-;${KAI}`;
const DM = `dm:${KAI}`;
const HI: Part[] = [{ type: "text", value: "hi" }];
const START = Date.parse("2026-11-30T10:00:00Z");

class FakeSender implements Sender {
  readonly sends: { target: Target; parts: Part[] }[] = [];

  constructor(private readonly failure: Error | null = null) {}

  send = async (target: Target, parts: Part[]): Promise<Sent> => {
    this.sends.push({ target, parts });
    if (this.failure !== null) {
      throw this.failure;
    }
    return { chatId: KAI_CHAT, messageId: "guid-9" };
  };
}

class Clock {
  at = START;

  readonly now = (): number => {
    return this.at;
  };
}

function withCard(parts: Part[], where: FirstMessage): Introduced {
  if (where.isGroup) {
    return { parts, introduced: false };
  }
  return { parts: [{ type: "contact" }, ...parts], introduced: true };
}

function outboxOver(db: FakeSupabase, sender: Sender): Outbox {
  const reporter = createReporter({ log: quiet });
  const store = new SupabaseOutbox(db.asClient());
  return new Outbox({ store, sender, introduce: withCard, reporter });
}

function quiet(): void {}

function setUp(sender: Sender = new FakeSender()) {
  const clock = new Clock();
  const db = new FakeSupabase({}, { now: clock.now });
  return { db, clock, outbox: outboxOver(db, sender) };
}

function onlyQueued(db: FakeSupabase) {
  const [row, extra] = db.world.queued;
  if (row === undefined || extra !== undefined) {
    throw new Error(`expected one queued message, found ${db.world.queued.length}`);
  }
  return row;
}

test("supabase outbox: a send to a new DM is queued, sent, and records its guid", async () => {
  const sender = new FakeSender();
  const { db, outbox } = setUp(sender);
  const sent = await outbox.send({ to: [KAI], parts: HI, idempotencyKey: "dm:hi" });
  assert.equal(sent.status, "sent");
  assert.equal(sent.provider_message_id, "guid-9");
  assert.equal(sent.conversation_id, DM);
  const row = onlyQueued(db);
  assert.equal(row.status, "sent");
  assert.equal(row.provider_message_id, "guid-9");
  assert.equal(row.last_error, null);
  assert.equal(sender.sends.length, 1);
});

test("supabase outbox: a first DM saves its chat id and is marked introduced", async () => {
  const sender = new FakeSender();
  const { db, outbox } = setUp(sender);
  await outbox.send({ to: [KAI], parts: HI, idempotencyKey: "dm:hi" });
  assert.deepEqual(db.written("provider_chats"), {
    conversation_id: DM,
    provider_chat_id: KAI_CHAT,
  });
  assert.equal(db.written("conversations").card_sent, true);
  assert.deepEqual(sender.sends[0]?.parts, [{ type: "contact" }, ...HI]);
  await outbox.send({ to: [KAI], parts: HI, idempotencyKey: "dm:again" });
  assert.deepEqual(sender.sends[1]?.parts, HI, "the card goes out once");
});

test("supabase outbox: a transient failure requeues with the error and a backoff", async () => {
  const { db, outbox } = setUp(new FakeSender(new SendError("messages not running")));
  const before = Date.now();
  await outbox.send({ to: [KAI], parts: HI, idempotencyKey: "dm:hi" });
  const row = onlyQueued(db);
  assert.equal(row.status, "queued");
  assert.equal(row.last_error, "messages not running");
  assert.ok(Date.parse(row.not_before as string) >= before + 60_000, "30s doubled once");
});

test("supabase outbox: a permanent failure is failed without retry", async () => {
  const { db, outbox } = setUp(new FakeSender(new SendError("no such chat", true)));
  await outbox.send({ to: [KAI], parts: HI, idempotencyKey: "dm:hi" });
  assert.equal(onlyQueued(db).status, "failed");
});

test("supabase outbox: the same key is queued and sent once", async () => {
  const sender = new FakeSender();
  const { db, outbox } = setUp(sender);
  const first = await outbox.send({ to: [KAI], parts: HI, idempotencyKey: "dm:hi" });
  const again = await outbox.send({ to: [KAI], parts: HI, idempotencyKey: "dm:hi" });
  assert.equal(again.id, first.id);
  assert.equal(db.world.queued.length, 1);
  assert.equal(sender.sends.length, 1);
});

test("supabase outbox: a claim takes due rows only and holds them for two minutes", async () => {
  const { db, clock } = setUp();
  const client = db.asClient();
  const store = new SupabaseOutbox(client);
  const conversationId = await conversationWith(client, [KAI]);
  const id = await enqueue(client, { conversationId, parts: HI, idempotencyKey: "k" });
  const [claimed] = await store.claim(undefined);
  assert.equal(claimed?.id, id);
  assert.equal(claimed?.attempts, 1);
  assert.deepEqual(await store.claim(undefined), [], "held while it sends");
  clock.at += 2 * 60_000;
  assert.equal((await store.claim(id)).length, 1, "a stuck claim comes back");
  assert.equal(await store.statusOf(id), "sending");
});

test("supabase outbox: a write the network dropped leaves the text sent, not resent", async () => {
  const sender = new FakeSender();
  const { db, outbox } = setUp(sender);
  const conversationId = await conversationWith(db.asClient(), [KAI]);
  await enqueue(db.asClient(), { conversationId, parts: HI, idempotencyKey: "k" });
  db.offlineWrites = 1;
  await assert.rejects(outbox.drain());
  await outbox.drain();
  assert.equal(sender.sends.length, 1);
  assert.equal(onlyQueued(db).status, "sent");
});

test("supabase outbox: a row read back as received is refused", async () => {
  const { db } = setUp();
  db.world.queued.push({ id: "in-1", status: "received" });
  const store = new SupabaseOutbox(db.asClient());
  await assert.rejects(store.statusOf("in-1"), /no outgoing message gets/);
});
