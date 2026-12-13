import assert from "node:assert/strict";
import { test } from "node:test";
import { type Inbound, SendError, TagUtils } from "../../src/core/index.js";
import { createIMessage, InboundUtils } from "../../src/imessage/index.js";

type SendRequest = {
  to: string;
  text?: string;
  attachments?: readonly string[];
  mentions?: unknown[];
  effect?: string;
};
type ChatRow = { id: string; chatId: string; text: string; createdAt: Date };
type History = Record<string, Date[]>;
type HistoryQuery = { chatId: string; before: Date };
type Listener = (message: unknown) => void;
type WatchOptions = { onIncomingMessage: Listener };
type Sdk = Parameters<typeof createIMessage>[0];

const GROUP = "any;+;chat1";
const KAI = "+15550001111";
const JORDAN = "+15550002222";
const KAI_DM = "iMessage;-;+15550001111";
const CARD_PATH = "/tmp/mushy/Mushy.vcf";
const WAIT_MS = 2_000;
const NO_WAIT = { findSentDelayMs: 0 };

const MENTIONS_SENT = [
  {
    to: GROUP,
    text: "Kai vs Jordan",
    mentions: [
      { address: KAI, start: 0, length: 3 },
      { address: JORDAN, start: 7, length: 6 },
    ],
  },
];

const row = {
  id: "guid-1",
  chatId: "any;+;chat123",
  chatKind: "group" as const,
  participant: KAI,
  isFromMe: false,
  kind: "text" as const,
  text: "mushy status",
  retractedAt: null,
  reaction: null,
  attachments: [],
  mentions: [],
  threadRootMessageId: null,
};

const LIKE = {
  kind: "like" as const,
  targetMessageId: "p:0/guid-42",
  emoji: null,
  textRange: { location: 0, length: 0 },
  isRemoved: false,
};

const GROUP_STATUS = {
  chatId: "any;+;chat123",
  isGroup: true,
  messageId: "guid-1",
  sender: KAI,
  parts: [{ type: "text", value: "mushy status" }],
};

const DM_STATUS = {
  chatId: "iMessage;-;+15550002222",
  isGroup: false,
  messageId: "guid-1",
  sender: JORDAN,
  parts: [{ type: "text", value: "mushy status" }],
};

class FakeSdk {
  sent: SendRequest[] = [];
  queries: string[] = [];
  private listener: Listener | null = null;

  constructor(
    private rows: ChatRow[] = [],
    private nicknames: Record<string, string> = {},
    private history: History | null = null,
  ) {}

  send = async (request: SendRequest) => {
    this.sent.push(request);
  };

  nickname = async (handle: string) => {
    return this.nicknames[handle] ?? null;
  };

  getMessages = async (query: HistoryQuery) => {
    if (this.history === null) {
      return this.rows;
    }
    this.queries.push(query.chatId);
    return datesBefore(this.history, query);
  };

  listGroupMemberships = async () => {
    return [{ chatId: GROUP, participants: [KAI, JORDAN], isJoined: true }];
  };

  startWatching = async ({ onIncomingMessage }: WatchOptions) => {
    this.listener = onIncomingMessage;
  };

  close = async () => {};

  emit(message: unknown) {
    if (this.listener === null) {
      throw new Error("nothing is watching");
    }
    this.listener(message);
  }
}

class Seen {
  events: Inbound[] = [];

  record = async (event: Inbound) => {
    this.events.push(event);
  };

  async until(count: number): Promise<void> {
    const deadline = Date.now() + WAIT_MS;
    while (this.events.length < count) {
      if (Date.now() > deadline) {
        throw new Error(`saw ${this.events.length} events, expected ${count}`);
      }
      await nextTick();
    }
  }
}

function datesBefore(history: History, query: HistoryQuery) {
  const dates = history[query.chatId];
  if (dates === undefined) {
    return [];
  }
  return dates.filter((date) => date < query.before);
}

function asSdk(fake: FakeSdk): Sdk {
  return fake as unknown as Sdk;
}

function chatRow(id: string, chatId: string, text: string, createdAt = new Date()): ChatRow {
  return { id, chatId, text, createdAt };
}

function text(value: string) {
  return { type: "text" as const, value };
}

function groupTarget() {
  return { chatId: GROUP, handles: [], isGroup: true };
}

function dmTarget(handle: string) {
  return { handles: [handle], isGroup: false };
}

function tapback(overrides: object = {}) {
  return { ...row, text: null, reaction: { ...LIKE, ...overrides } };
}

function nextTick() {
  return new Promise((resolve) => setImmediate(resolve));
}

function isPermanentSendError(error: unknown) {
  return error instanceof SendError && error.permanent;
}

function first<T>(list: T[]): T {
  if (list.length === 0) {
    throw new Error("expected at least one item");
  }
  return list[0] as T;
}

test("sends each part to the existing chat and returns the first part's guid", async () => {
  const start = Date.now();
  const fake = new FakeSdk([
    chatRow("guid-2", GROUP, "second", new Date(start + 10)),
    chatRow("guid-1", GROUP, "first", new Date(start)),
  ]);
  const result = await createIMessage(asSdk(fake), NO_WAIT).send(groupTarget(), [
    text("first"),
    text("second"),
  ]);
  assert.deepEqual(fake.sent, [
    { to: GROUP, text: "first" },
    { to: GROUP, text: "second" },
  ]);
  assert.deepEqual(result, { chatId: GROUP, messageId: "guid-1" });
});

test("a link goes out as its own text, after the text before it", async () => {
  const paying = "pay $20.91 to lock in no on it rains";
  const fake = new FakeSdk([chatRow("guid-1", KAI_DM, paying)]);
  const result = await createIMessage(asSdk(fake), NO_WAIT).send(dmTarget(KAI), [
    text("pay $20.91 to lock in no on it rains"),
    { type: "link", value: "https://pay.test/pay/1" },
    text("also what should i call you?"),
  ]);
  assert.deepEqual(fake.sent, [
    { to: KAI, text: paying },
    { to: KAI, text: "https://pay.test/pay/1" },
    { to: KAI, text: "also what should i call you?" },
  ]);
  assert.equal(result.messageId, "guid-1");
});

test("starts a DM from a handle and learns its chat id", async () => {
  const fake = new FakeSdk([chatRow("guid-1", KAI_DM, "hi")]);
  const result = await createIMessage(asSdk(fake), NO_WAIT).send(dmTarget(KAI), [text("hi")]);
  assert.equal(first(fake.sent).to, KAI);
  assert.equal(result.chatId, KAI_DM);
});

test("refuses to start a group, permanently", async () => {
  const fake = new FakeSdk();
  const target = { handles: ["+1", "+2"], isGroup: true };
  await assert.rejects(
    createIMessage(asSdk(fake), NO_WAIT).send(target, [text("hi")]),
    isPermanentSendError,
  );
});

test("a contact part goes out as the card's .vcf, and is skipped without one", async () => {
  const parts = [text("hey"), { type: "contact" as const }];
  const withCard = new FakeSdk([chatRow("guid-1", GROUP, "hey")]);
  const carded = createIMessage(asSdk(withCard), { contactCard: CARD_PATH, ...NO_WAIT });
  await carded.send(groupTarget(), parts);
  assert.deepEqual(withCard.sent, [
    { to: GROUP, text: "hey" },
    { to: GROUP, attachments: [CARD_PATH] },
  ]);
  const bare = new FakeSdk([chatRow("guid-1", GROUP, "hey")]);
  await createIMessage(asSdk(bare), NO_WAIT).send(groupTarget(), parts);
  assert.deepEqual(bare.sent, [{ to: GROUP, text: "hey" }]);
});

test("a pause part waits before the next part and sends nothing itself", async () => {
  const parts = [{ type: "contact" as const }, { type: "pause" as const, ms: 50 }, text("hey")];
  const fake = new FakeSdk([chatRow("guid-1", GROUP, "hey")]);
  const started = Date.now();
  await createIMessage(asSdk(fake), { contactCard: CARD_PATH, ...NO_WAIT }).send(
    groupTarget(),
    parts,
  );
  assert.ok(Date.now() - started >= 50, "waited out the pause");
  assert.deepEqual(fake.sent, [
    { to: GROUP, attachments: [CARD_PATH] },
    { to: GROUP, text: "hey" },
  ]);
});

test("a text marked as a reply goes out as an inline reply to the part before it", async () => {
  const fake = new FakeSdk([chatRow("card-guid", GROUP, "")]);
  const transport = createIMessage(asSdk(fake), { contactCard: CARD_PATH, ...NO_WAIT });
  await transport.send(groupTarget(), [
    { type: "contact" },
    { type: "text", value: "save my contact", repliesToPrevious: true },
    text("then text mushy"),
  ]);
  assert.deepEqual(fake.sent, [
    { to: GROUP, attachments: [CARD_PATH] },
    { to: GROUP, text: "save my contact", replyTo: "card-guid" },
    { to: GROUP, text: "then text mushy" },
  ]);
});

test(
  "tags go out as @mentions in a group, using a shared nickname for someone unnamed",
  async () => {
    const value = `${TagUtils.tag(KAI, { [KAI]: "Kai" })} vs ${TagUtils.tag(JORDAN)}`;
    const fake = new FakeSdk([chatRow("guid-1", GROUP, "Kai vs Jordan")], { [JORDAN]: "Jordan" });
    const result = await createIMessage(asSdk(fake), NO_WAIT).send(groupTarget(), [text(value)]);
    assert.deepEqual(fake.sent, MENTIONS_SENT);
    assert.equal(result.messageId, "guid-1", "finds its row by the text people see");
  },
);

test("a text with an effect asks the kit to send it with that effect", async () => {
  const fake = new FakeSdk([chatRow("guid-1", GROUP, "you won")]);
  const part = { type: "text" as const, value: "you won", effect: "confetti" as const };
  await createIMessage(asSdk(fake), NO_WAIT).send(groupTarget(), [part]);
  assert.deepEqual(fake.sent, [{ to: GROUP, text: "you won", effect: "confetti" }]);
});

test("in a DM a tag is just the name", async () => {
  const fake = new FakeSdk();
  const transport = createIMessage(asSdk(fake), NO_WAIT);
  await transport.send(dmTarget(KAI), [text(`sent you $5, ${TagUtils.tag(KAI)}`)]);
  assert.deepEqual(fake.sent, [{ to: KAI, text: "sent you $5, (555) 000-1111" }]);
});

test("keeps a group text with its chat and sender", () => {
  assert.deepEqual(InboundUtils.toInbound(row), GROUP_STATUS);
});

test("every group's membership comes from chat.db in one read", async () => {
  const transport = createIMessage(asSdk(new FakeSdk()), NO_WAIT);
  assert.deepEqual(await transport.memberships(), [
    { chatId: GROUP, joined: true, members: [KAI, JORDAN] },
  ]);
});

test("an inline reply carries the guid of the message it replied to", () => {
  const reply = { ...row, text: "whos in", threadRootMessageId: "guid-42" };
  const parts = [{ type: "text", value: "whos in" }];
  assert.deepEqual(InboundUtils.toInbound(reply), { ...GROUP_STATUS, parts, replyTo: "guid-42" });
});

test("maps a 👍 tapback to its bare target guid so it can be matched to our message", () => {
  assert.deepEqual(InboundUtils.toInbound(tapback())?.parts, [
    { type: "reaction", emoji: "👍", targetMessageId: "guid-42" },
  ]);
});

test("records an un-👍 as a removal, never as a vote", () => {
  assert.deepEqual(InboundUtils.toInbound(tapback({ isRemoved: true }))?.parts, [
    { type: "reaction-removed", emoji: "👍", targetMessageId: "guid-42" },
  ]);
});

test("keeps custom emoji reactions", () => {
  assert.deepEqual(InboundUtils.toInbound(tapback({ kind: "emoji", emoji: "🔥" }))?.parts, [
    { type: "reaction", emoji: "🔥", targetMessageId: "guid-42" },
  ]);
});

test("records an untargeted reaction bare", () => {
  const untargeted = InboundUtils.toInbound(tapback({ targetMessageId: null }));
  assert.deepEqual(untargeted?.parts, [{ type: "reaction" }]);
});

test("drops the attachment placeholder character but keeps the attachment", () => {
  const message = { ...row, text: "￼ look", attachments: [{} as never] };
  const parts = InboundUtils.toInbound(message)?.parts;
  assert.deepEqual(parts, [{ type: "text", value: "look" }, { type: "attachment" }]);
});

test(
  "ignores our own messages, unsent ones, unknown chats and group events other than an add",
  () => {
    assert.equal(InboundUtils.toInbound({ ...row, isFromMe: true }), null);
    assert.equal(InboundUtils.toInbound({ ...row, retractedAt: new Date() }), null);
    assert.equal(InboundUtils.toInbound({ ...row, chatId: null }), null);
    assert.equal(InboundUtils.toInbound({ ...row, kind: "nameChanged" }), null);
    const added = InboundUtils.toInbound({ ...row, kind: "memberAdded" });
    assert.deepEqual(added?.parts, [{ type: "member-added" }]);
    assert.equal(InboundUtils.toInbound({ ...row, text: "   " }), null);
  },
);

test("never records a message it can't attribute", () => {
  assert.equal(InboundUtils.toInbound({ ...row, participant: null }), null);
  assert.equal(InboundUtils.toInbound({ ...tapback(), participant: null }), null);
});

test(
  "from-me rows are Mushy's own sends and are never read, even ones that look like commands",
  () => {
    const unattributed = { ...row, isFromMe: true, participant: null, text: "mushy status" };
    assert.equal(InboundUtils.toInbound({ ...row, isFromMe: true }), null);
    assert.equal(InboundUtils.toInbound(unattributed), null);
    assert.equal(InboundUtils.toInbound({ ...tapback(), isFromMe: true }), null);
  },
);

test("a DM's sender is the other person", () => {
  const dm = {
    ...row,
    chatId: "iMessage;-;+15550002222",
    chatKind: "dm" as const,
    participant: JORDAN,
  };
  assert.deepEqual(InboundUtils.toInbound(dm), DM_STATUS);
});

test("watch hands the bot only rows worth reading, as events, in order", async () => {
  const fake = new FakeSdk();
  const seen = new Seen();
  await createIMessage(asSdk(fake), NO_WAIT).watch(seen.record);
  const rows = [row, { ...row, isFromMe: true }, { ...row, id: "guid-2", text: "mushy help" }];
  for (const message of rows) {
    fake.emit(message);
  }
  await seen.until(2);
  assert.deepEqual(
    seen.events.map((event) => event.messageId),
    ["guid-1", "guid-2"],
  );
});

test("recent texts keep who sent them, mark mushy's own, and skip empty or unsent ones", () => {
  assert.deepEqual(InboundUtils.recentText(row), [
    { messageId: "guid-1", sender: KAI, text: "mushy status" },
  ]);
  const own = { ...row, isFromMe: true, participant: null, text: "hey i'm mushy" };
  assert.deepEqual(InboundUtils.recentText(own), [
    { messageId: "guid-1", sender: null, text: "hey i'm mushy" },
  ]);
  assert.deepEqual(InboundUtils.recentText({ ...row, text: "￼" }), []);
  assert.deepEqual(InboundUtils.recentText({ ...row, retractedAt: new Date() }), []);
});
