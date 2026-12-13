import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MemoryStore,
  Outbox,
  type FirstMessage,
  type Introduced,
  type Part,
  type Sender,
  type Sent,
  type SentLog,
  type SentRecord,
  type Target,
} from "../../src/core/index.js";

const KAI = "+15550001111";
const KAI_CHAT = `any;-;${KAI}`;

const CRASHED_SENT_LOG = `[{
  "attempt": {
    "row": {
      "id": "out-1",
      "conversationId": "dm:${KAI}",
      "parts": [{ "type": "text", "value": "pay $10.61 to lock in yes" }],
      "attempts": 0
    },
    "destination": {
      "isGroup": false,
      "introduced": false,
      "handles": ["${KAI}"]
    },
    "parts": [{ "type": "contact" }, { "type": "text", "value": "pay $10.61 to lock in yes" }],
    "introduced": true
  },
  "sent": { "chatId": "${KAI_CHAT}", "messageId": "guid-old" }
}]`;
class RecordingSender implements Sender {
  readonly sends: { target: Target; parts: Part[] }[] = [];

  send = async (target: Target, parts: Part[]): Promise<Sent> => {
    this.sends.push({ target, parts });
    return { chatId: KAI_CHAT, messageId: `guid-${this.sends.length}` };
  };
}

class FixtureSentLog implements SentLog {
  saved: SentRecord[] | null = null;

  constructor(private readonly json: string) {}

  async load(): Promise<SentRecord[]> {
    return JSON.parse(this.json) as SentRecord[];
  }

  async save(records: SentRecord[]): Promise<void> {
    this.saved = records;
  }
}

function withCard(parts: Part[], where: FirstMessage): Introduced {
  if (where.isGroup) {
    return { parts, introduced: false };
  }
  return { parts: [{ type: "contact" }, ...parts], introduced: true };
}

test("a sent log left by a crash is recorded, not resent", async () => {
  const store = new MemoryStore();
  const conversationId = await store.conversationWith([KAI]);
  const parts: Part[] = [{ type: "text", value: "pay $10.61 to lock in yes" }];
  await store.enqueue({ conversationId, parts, idempotencyKey: "game:g1:charge:0" });
  const sender = new RecordingSender();
  const sentLog = new FixtureSentLog(CRASHED_SENT_LOG);
  const outbox = new Outbox({ store, sender, sentLog, introduce: withCard });
  await outbox.drain();
  assert.equal(sender.sends.length, 0, "never sent twice");
  const outbound = await store.outbound("out-1");
  assert.equal(outbound.status, "sent");
  assert.equal(outbound.deliveredId, "guid-old");
  const destination = await store.destination(conversationId);
  assert.equal(destination.introduced, true);
  assert.equal(destination.chatId, KAI_CHAT);
  assert.deepEqual(sentLog.saved, []);
});

test("the outbox sends a first message with the introduction and records it", async () => {
  const store = new MemoryStore();
  const sender = new RecordingSender();
  const outbox = new Outbox({ store, sender, introduce: withCard });
  const parts: Part[] = [{ type: "text", value: "hey" }];
  const first = await outbox.send({ to: [KAI], parts, idempotencyKey: "k1" });
  const second = await outbox.send({ to: [KAI], parts, idempotencyKey: "k2" });
  assert.equal(first.provider_message_id, "guid-1");
  assert.equal(second.status, "sent");
  assert.deepEqual(
    sender.sends.map((send) => send.parts),
    [[{ type: "contact" }, ...parts], parts],
  );
  assert.deepEqual(sender.sends[1]?.target, { chatId: KAI_CHAT, handles: [KAI], isGroup: false });
});
