import assert from "node:assert/strict";
import { test } from "node:test";
import {
  Outbox,
  SendError,
  type Part,
  type Sender,
  type SentLog,
  type SentRecord,
  type Target,
} from "@parley/core";
import { introduce, type Introduction } from "@parley/plugins";
import { SupabaseOutbox, type SupabaseClientLike } from "../src/index";

type Value = Record<string, unknown>;
type Write = { table: string; value: Value };
type Call = { target: Target; parts: Part[] };
type DbOptions = {
  cardSent?: boolean;
  chatId?: string | null;
  attempts?: number;
  isGroup?: boolean;
};

const DM_CHAT = "any;-;+15550001111";
const LINE = "save this number";
const INTRO: Introduction = { kind: "line", text: LINE };
const DM_LINE = "reply ok so my links work";
const DM_NAME_LINE = "reply with your name so my links work";
const CARD: Introduction = { kind: "card", dmLine: DM_LINE, dmNameLine: DM_NAME_LINE };
const CONTACT: Part = { type: "contact" };
const OK = { data: null, error: null };
const OFFLINE = {
  data: null,
  error: {
    message: "TypeError: fetch failed",
    details: "Caused by: Error: read ECONNRESET (ECONNRESET)",
  },
};

const NEW_PROVIDER_CHAT = {
  conversation_id: "c1",
  provider_chat_id: DM_CHAT,
};

class SelectQuery {
  constructor(private conversation: Value) {}

  eq = () => this;

  single = async () => ({ data: this.conversation, error: null });
}

class UpdateQuery {
  constructor(
    private db: FakeDb,
    private table: string,
    private value: Value,
  ) {}

  eq = async () => {
    if (this.db.offlineWrites > 0) {
      this.db.offlineWrites -= 1;
      return OFFLINE;
    }
    this.db.writes.push({ table: this.table, value: this.value });
    return OK;
  };
}

class FakeTable {
  constructor(
    private db: FakeDb,
    private table: string,
  ) {}

  select = () => {
    if (this.table === "messages") {
      return new SelectQuery({ id: "offer-1" });
    }
    return new SelectQuery(this.db.conversation);
  };

  upsert = async (value: Value) => {
    if (this.db.brokenTable === this.table) {
      return { data: null, error: { message: "duplicate key value", code: "23505" } };
    }
    this.db.writes.push({ table: this.table, value });
    return OK;
  };

  update = (value: Value) => new UpdateQuery(this.db, this.table, value);
}

class FakeDb {
  writes: Write[] = [];
  offlineWrites = 0;
  brokenTable: string | null = null;
  conversation: Value;
  private row: Value;

  constructor(options: DbOptions = {}) {
    const { cardSent = true, chatId = DM_CHAT, attempts = 1, isGroup = false } = options;
    this.row = {
      id: "m1",
      conversation_id: "c1",
      parts: [{ type: "text", value: "hi" }],
      attempts,
    };
    this.conversation = {
      is_group: isGroup,
      card_sent: cardSent,
      participants: [{ handle: "+15550001111" }],
      provider_chats: providerChats(chatId),
    };
  }

  rpc = async () => ({ data: this.claimable(), error: null });

  from = (table: string) => new FakeTable(this, table);

  claimable(): Value[] {
    const sent = this.writes.some((write) => write.value.status === "sent");
    if (sent) {
      return [];
    }
    return [this.row];
  }

  asDb(): SupabaseClientLike {
    return this as unknown as SupabaseClientLike;
  }

  written(table: string): Value {
    const write = this.writes.find((candidate) => candidate.table === table);
    if (write === undefined) {
      throw new Error(`nothing was written to ${table}`);
    }
    return write.value;
  }

  messageUpdate(): Value {
    return this.written("messages");
  }
}

class FakeSender implements Sender {
  calls: Call[] = [];

  constructor(private result: "ok" | Error) {}

  send = async (target: Target, parts: Part[]) => {
    this.calls.push({ target, parts });
    if (this.result instanceof Error) {
      throw this.result;
    }
    return { chatId: chatIdOf(target), messageId: "guid-9" };
  };
}

function providerChats(chatId: string | null) {
  if (chatId === null) {
    return null;
  }
  return { provider_chat_id: chatId };
}

function chatIdOf(target: Target) {
  if (target.chatId === undefined) {
    return DM_CHAT;
  }
  return target.chatId;
}

type OutboxSettings = { introduction: Introduction; sentLog?: SentLog };

function createOutbox(client: SupabaseClientLike, sender: Sender, settings: OutboxSettings) {
  const introducer = new FirstMessageIntroducer(settings.introduction);
  return new Outbox({
    store: new SupabaseOutbox(client),
    sender,
    sentLog: settings.sentLog,
    introduce: introducer.introduce,
  });
}

class FirstMessageIntroducer {
  constructor(private readonly introduction: Introduction) {}

  introduce = (parts: Part[], where: { isGroup: boolean }) => {
    return introduce(parts, this.introduction, where.isGroup);
  };
}

function drain(db: FakeDb, sender: FakeSender, introduction: Introduction) {
  return createOutbox(db.asDb(), sender, { introduction }).drain();
}

function firstCall(sender: FakeSender): Call {
  const call = sender.calls[0];
  if (call === undefined) {
    throw new Error("nothing was sent");
  }
  return call;
}

test("sends to the known chat and records the guid", async () => {
  const sender = new FakeSender("ok");
  const db = new FakeDb();
  await drain(db, sender, INTRO);
  assert.equal(firstCall(sender).target.chatId, DM_CHAT);
  assert.equal(db.messageUpdate().status, "sent");
  assert.equal(db.messageUpdate().provider_message_id, "guid-9");
});

test("remembers the chat id for a brand new conversation", async () => {
  const db = new FakeDb({ chatId: null });
  await drain(db, new FakeSender("ok"), INTRO);
  assert.deepEqual(db.written("provider_chats"), NEW_PROVIDER_CHAT);
});

test("adds the save-my-number line to a conversation's first message only", async () => {
  const sender = new FakeSender("ok");
  const db = new FakeDb({ cardSent: false });
  await drain(db, sender, INTRO);
  assert.deepEqual(firstCall(sender).parts, [
    { type: "text", value: "hi" },
    { type: "text", value: LINE },
  ]);
  assert.equal(db.written("conversations").card_sent, true);
});

test("requeues with backoff on a transient failure", async () => {
  const db = new FakeDb();
  await drain(db, new FakeSender(new SendError("messages not running")), INTRO);
  assert.equal(db.messageUpdate().status, "queued");
  assert.equal(db.messageUpdate().last_error, "messages not running");
});

test("fails without retry on a permanent error", async () => {
  const db = new FakeDb();
  await drain(db, new FakeSender(new SendError("no group", true)), INTRO);
  assert.equal(db.messageUpdate().status, "failed");
});

test("gives up after the last attempt", async () => {
  const db = new FakeDb({ attempts: 5 });
  await drain(db, new FakeSender(new SendError("still down")), INTRO);
  assert.equal(db.messageUpdate().status, "failed");
});

test("a group's first message opens with the card, with nothing to react to", async () => {
  const sender = new FakeSender("ok");
  const db = new FakeDb({ cardSent: false, isGroup: true });
  await drain(db, sender, CARD);
  assert.deepEqual(firstCall(sender).parts, [CONTACT, { type: "text", value: "hi" }]);
  assert.equal(db.written("conversations").card_sent, true);
  assert.equal(db.writes.some((write) => write.table === "message_actions"), false);
});

test("a group that already had the card never gets it again", async () => {
  const sender = new FakeSender("ok");
  const db = new FakeDb({ cardSent: true, isGroup: true });
  await drain(db, sender, CARD);
  assert.deepEqual(firstCall(sender).parts, [{ type: "text", value: "hi" }]);
});

test("a sent message the network kept from being recorded is recorded, not resent", async () => {
  const sender = new FakeSender("ok");
  const db = new FakeDb();
  const outbox = createOutbox(db.asDb(), sender, { introduction: INTRO });
  db.offlineWrites = 1;
  await assert.rejects(outbox.drain());
  assert.equal(sender.calls.length, 1);
  await outbox.drain();
  assert.equal(sender.calls.length, 1);
  assert.equal(db.messageUpdate().status, "sent");
  assert.equal(db.messageUpdate().provider_message_id, "guid-9");
});

test("a send that can't be fully recorded is marked sent, and the outbox goes on", async () => {
  const sender = new FakeSender("ok");
  const db = new FakeDb({ chatId: null });
  db.brokenTable = "provider_chats";
  const outbox = createOutbox(db.asDb(), sender, { introduction: INTRO });
  await outbox.drain();
  assert.equal(db.messageUpdate().status, "sent", "not resent, not stuck");
  await outbox.drain();
  assert.equal(sender.calls.length, 1);
});

class KeptSentLog implements SentLog {
  kept: SentRecord[] = [];

  load = async () => this.kept;

  save = async (delivered: SentRecord[]) => {
    this.kept = JSON.parse(JSON.stringify(delivered)) as SentRecord[];
  };
}

test("a restart during an outage still records the sent message instead of resending", async () => {
  const sender = new FakeSender("ok");
  const db = new FakeDb();
  const log = new KeptSentLog();
  const before = createOutbox(db.asDb(), sender, { introduction: INTRO, sentLog: log });
  db.offlineWrites = 1;
  await assert.rejects(before.drain());
  assert.equal(log.kept.length, 1, "remembered on disk while the network is down");
  const afterRestart = createOutbox(db.asDb(), sender, { introduction: INTRO, sentLog: log });
  await afterRestart.drain();
  assert.equal(sender.calls.length, 1, "not sent twice");
  assert.equal(db.messageUpdate().status, "sent");
  assert.equal(log.kept.length, 0);
});

class SharedConversationDb {
  conversation: Value = {
    is_group: false,
    card_sent: false,
    participants: [{ handle: "+15550001111" }],
    provider_chats: providerChats(DM_CHAT),
  };

  rpc = async (_name: string, args: { p_id: string }) => ({
    data: [{ id: args.p_id, conversation_id: "c1", parts: textOf(args.p_id), attempts: 1 }],
    error: null,
  });

  from = (table: string) => new SharedTable(this, table);

  asDb(): SupabaseClientLike {
    return this as unknown as SupabaseClientLike;
  }
}

class SharedTable {
  constructor(
    private db: SharedConversationDb,
    private table: string,
  ) {}

  select = () => new SelectQuery(this.db.conversation);

  upsert = async () => OK;

  update = (value: Value) => new SharedUpdate(this.db, this.table, value);
}

class SharedUpdate {
  constructor(
    private db: SharedConversationDb,
    private table: string,
    private value: Value,
  ) {}

  eq = async () => {
    if (this.table === "conversations") {
      this.db.conversation = { ...this.db.conversation, ...this.value };
    }
    return OK;
  };
}

class SlowSender implements Sender {
  calls: Call[] = [];
  inFlight = 0;
  mostAtOnce = 0;

  send = async (target: Target, parts: Part[]) => {
    this.inFlight += 1;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.inFlight);
    this.calls.push({ target, parts });
    await new Promise(setImmediate);
    this.inFlight -= 1;
    return { chatId: chatIdOf(target), messageId: "guid-9" };
  };
}

function textOf(value: string): Part[] {
  return [{ type: "text", value }];
}

function introducedCount(sender: SlowSender) {
  return sender.calls.filter((call) => call.parts.some(isLine)).length;
}

function isLine(part: Part) {
  return part.type === "text" && part.value === LINE;
}

test("two sends to one new conversation at once go one after another, intro once", async () => {
  const db = new SharedConversationDb();
  const sender = new SlowSender();
  const outbox = createOutbox(db.asDb(), sender, { introduction: INTRO });
  await Promise.all([outbox.drain("m1"), outbox.drain("m2")]);
  assert.equal(sender.calls.length, 2);
  assert.equal(sender.mostAtOnce, 1);
  assert.equal(introducedCount(sender), 1);
});

type QueueRow = Value & { id: string; status: string };

const QUEUE_CONVERSATION = {
  is_group: false,
  card_sent: true,
  participants: [{ handle: "+15550001111" }],
  provider_chats: providerChats(DM_CHAT),
};

class QueueDb {
  readonly rows = new Map<string, QueueRow>();
  claims = 0;

  slowClaimsById = false;

  rpc = async (_name: string, args: { p_id?: string }) => {
    this.claims += 1;
    if (this.slowClaimsById && args.p_id !== undefined) {
      await afterTicks(5);
    }
    const claimed: Value[] = [];
    for (const row of this.rows.values()) {
      const wanted = args.p_id === undefined || args.p_id === row.id;
      if (wanted && row.status === "queued") {
        row.status = "sending";
        claimed.push({ ...row });
      }
    }
    return { data: claimed, error: null };
  };

  from = (table: string) => new QueueTable(this, table);

  add(id: string) {
    const row = { id, conversation_id: "c1", parts: textOf(id), attempts: 1, status: "queued" };
    this.rows.set(id, row);
  }

  asDb(): SupabaseClientLike {
    return this as unknown as SupabaseClientLike;
  }
}

async function afterTicks(ticks: number) {
  for (let tick = 0; tick < ticks; tick++) {
    await new Promise(setImmediate);
  }
}

class QueueTable {
  private id = "";

  constructor(
    private db: QueueDb,
    private table: string,
  ) {}

  upsert = async (value: Value) => {
    if (this.table === "messages") {
      this.db.add(String(value.idempotency_key));
    }
    return OK;
  };

  select = () => this;

  eq = (column: string, value: string) => {
    this.id = value;
    return this;
  };

  single = async () => {
    if (this.table === "conversations") {
      return { data: QUEUE_CONVERSATION, error: null };
    }
    const row = this.db.rows.get(this.id);
    return { data: row, error: null };
  };

  update = (value: Value) => new QueueUpdate(this.db, this.table, value);
}

class QueueUpdate {
  constructor(
    private db: QueueDb,
    private table: string,
    private value: Value,
  ) {}

  eq = async (_column: string, id: string) => {
    const row = this.db.rows.get(id);
    if (this.table === "messages" && row) {
      Object.assign(row, this.value);
    }
    return OK;
  };
}

class GatedSender implements Sender {
  calls: string[] = [];
  private opened = false;
  private waiting: (() => void)[] = [];

  send = async (target: Target, parts: Part[]) => {
    const first = parts[0];
    this.calls.push(first && first.type === "text" ? first.value : "?");
    if (!this.opened) {
      await new Promise<void>(this.park);
    }
    return { chatId: chatIdOf(target), messageId: `guid-${this.calls.length}` };
  };

  open() {
    this.opened = true;
    for (const resume of this.waiting.splice(0)) {
      resume();
    }
  }

  private readonly park = (resume: () => void) => {
    this.waiting.push(resume);
  };
}

test("send waits for its own text even when another drain claimed it first", async () => {
  const db = new QueueDb();
  db.slowClaimsById = true;
  const sender = new GatedSender();
  const outbox = createOutbox(db.asDb(), sender, { introduction: INTRO });
  const sending = outbox.send({ conversationId: "c1", parts: textOf("hi"), idempotencyKey: "m1" });
  await new Promise(setImmediate);
  const realtime = outbox.drain();
  let returned = false;
  const watch = sending.then(() => {
    returned = true;
  });
  await afterTicks(20);
  assert.deepEqual(sender.calls, ["m1"]);
  assert.equal(returned, false);
  sender.open();
  await Promise.all([watch, realtime]);
  assert.equal(db.rows.get("m1")?.status, "sent");
  assert.deepEqual(sender.calls, ["m1"]);
});

test("overlapping full drains never send the same text twice", async () => {
  const db = new QueueDb();
  db.add("m1");
  db.add("m2");
  const sender = new GatedSender();
  const outbox = createOutbox(db.asDb(), sender, { introduction: INTRO });
  const first = outbox.drain();
  await new Promise(setImmediate);
  for (const row of db.rows.values()) {
    row.status = "queued";
  }
  const second = outbox.drain();
  sender.open();
  await Promise.all([first, second]);
  assert.deepEqual(sender.calls.sort(), ["m1", "m2"]);
});
