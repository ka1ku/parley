import type { CoreStores, Inbound, InboxStore, OutboxStore, Part } from "../core/index.js";
import type { TestClock } from "./clock.js";

export type ContractSubject = {
  stores: CoreStores;
  clock: TestClock;
  addPerson(handle: string, name: string | null): void;
};

export type StoreContractCase = {
  name: string;
  distinctGroups?: true;
  run(subject: ContractSubject): Promise<void>;
};

const KAI = "+15550001111";
const JO = "+15550002222";
const SAM = "+15550003333";
const GROUP_CHAT = "contract;+;group";
const HI: Part[] = [{ type: "text", value: "hi" }];
const CLAIM_HOLD_MS = 2 * 60_000;

export const CORE_STORE_CONTRACT: StoreContractCase[] = [
  { name: "a repeated inbound message is recorded once", run: recordsOnce },
  { name: "texts from one chat land in one conversation", run: oneConversationPerChat },
  { name: "a DM lands in the conversation with its sender", run: dmIsConversationWith },
  { name: "sent parts are found by delivered id, inbound ones are not", run: findsSentParts },
  { name: "a reaction finds its message's conversation and action", run: findsReactedTo },
  { name: "the last group is the sender's latest group text", run: findsLastGroup },
  { name: "names come back only for people with one", run: namesOnlyNamed },
  { name: "the same handles make the same conversation", run: sameHandlesSameConversation },
  {
    name: "different handle sets make different conversations",
    distinctGroups: true,
    run: differentHandlesDifferentConversations,
  },
  { name: "a repeated idempotency key enqueues once", run: enqueuesOnce },
  { name: "a claimed row is held, then claimable again", run: claimHolds },
  { name: "a claim by id takes only that row", run: claimsById },
  { name: "a failure either requeues or fails for good", run: failureRequeuesOrFails },
  { name: "a sent row reads back with its delivered id", run: sentReadsBack },
  { name: "a destination remembers its chat id and introduction", run: destinationRemembers },
];

async function recordsOnce({ stores }: ContractSubject): Promise<void> {
  const event = groupText(KAI, "m-1");
  expectTrue((await stores.inbox.record(event)) !== null, "the first copy is recorded");
  expectEqual(await stores.inbox.record(event), null, "a repeat");
}

async function oneConversationPerChat({ stores }: ContractSubject): Promise<void> {
  const first = await recorded(stores.inbox, groupText(KAI, "m-1"));
  const second = await recorded(stores.inbox, groupText(JO, "m-2"));
  expectEqual(second.conversationId, first.conversationId, "the group's conversation");
}

async function dmIsConversationWith({ stores }: ContractSubject): Promise<void> {
  const dm = await recorded(stores.inbox, dmText(KAI, "m-1"));
  const withKai = await stores.outbox.conversationWith([KAI]);
  expectEqual(dm.conversationId, withKai, "the DM conversation");
}

async function findsSentParts(subject: ContractSubject): Promise<void> {
  const { stores } = subject;
  await sentMessage(subject, "guid-out");
  await stores.inbox.record(groupText(KAI, "guid-in"));
  expectEqual(await stores.inbox.sentParts("guid-out"), HI, "the sent parts");
  expectEqual(await stores.inbox.sentParts("guid-in"), null, "an inbound message");
  expectEqual(await stores.inbox.sentParts("guid-missing"), null, "an unknown message");
}

async function findsReactedTo(subject: ContractSubject): Promise<void> {
  const { stores } = subject;
  const sent = await sentMessage(subject, "guid-out");
  await stores.inbox.attach(sent.id, "game.react", { game: "g1" });
  await stores.inbox.attach(sent.id, "other", {});
  const reacted = await stores.inbox.reactedTo("guid-out");
  expectEqual(reacted, {
    conversationId: sent.conversationId,
    action: { name: "game.react", data: { game: "g1" } },
  }, "the reacted message");
  expectEqual(await stores.inbox.reactedTo("guid-missing"), null, "an unknown message");
}

async function findsLastGroup({ stores }: ContractSubject): Promise<void> {
  expectEqual(await stores.inbox.lastGroupOf(KAI), null, "before any text");
  await stores.inbox.record(dmText(KAI, "m-1"));
  expectEqual(await stores.inbox.lastGroupOf(KAI), null, "a DM is not a group");
  const group = await recorded(stores.inbox, groupText(KAI, "m-2"));
  expectEqual(await stores.inbox.lastGroupOf(KAI), group.conversationId, "the group");
}

async function namesOnlyNamed(subject: ContractSubject): Promise<void> {
  subject.addPerson(KAI, "Kai");
  subject.addPerson(JO, null);
  expectEqual(await subject.stores.people.names([KAI, JO, SAM]), { [KAI]: "Kai" }, "the names");
  expectEqual(await subject.stores.people.names([]), {}, "nobody");
}

async function sameHandlesSameConversation({ stores }: ContractSubject): Promise<void> {
  const first = await stores.outbox.conversationWith([KAI, JO]);
  const again = await stores.outbox.conversationWith([JO, KAI, JO]);
  expectEqual(again, first, "the group of the same people");
  expectTrue((await stores.outbox.destination(first)).isGroup, "more than one handle is a group");
  const dm = await stores.outbox.conversationWith([KAI]);
  expectEqual((await stores.outbox.destination(dm)).isGroup, false, "one handle is a DM");
}

async function differentHandlesDifferentConversations({ stores }: ContractSubject): Promise<void> {
  const first = await stores.outbox.conversationWith([KAI, JO]);
  const other = await stores.outbox.conversationWith([KAI, SAM]);
  expectTrue(first !== other, "another group gets its own conversation");
}

async function enqueuesOnce({ stores }: ContractSubject): Promise<void> {
  const conversationId = await stores.outbox.conversationWith([KAI]);
  const first = await stores.outbox.enqueue({ conversationId, parts: HI, idempotencyKey: "k" });
  const again = await stores.outbox.enqueue({ conversationId, parts: HI, idempotencyKey: "k" });
  expectEqual(again, first, "the same id");
}

async function claimHolds({ stores, clock }: ContractSubject): Promise<void> {
  const id = await queued(stores.outbox, "k");
  const [claimed] = await stores.outbox.claim(undefined);
  expectEqual(claimed && claimed.id, id, "the claimed row");
  expectEqual(claimed && claimed.attempts, 1, "attempts");
  expectEqual(await stores.outbox.statusOf(id), "sending", "the status");
  expectEqual(await stores.outbox.claim(undefined), [], "while held");
  clock.advance(CLAIM_HOLD_MS);
  expectEqual((await stores.outbox.claim(undefined)).length, 1, "after the hold");
}

async function claimsById({ stores }: ContractSubject): Promise<void> {
  await queued(stores.outbox, "first");
  const second = await queued(stores.outbox, "second");
  const claimed = await stores.outbox.claim(second);
  expectEqual(claimed.map((row) => row.id), [second], "only that row");
}

async function failureRequeuesOrFails({ stores, clock }: ContractSubject): Promise<void> {
  const retried = await queued(stores.outbox, "retried");
  const failed = await queued(stores.outbox, "failed");
  await stores.outbox.claim(undefined);
  const later = new Date(clock.now + 30_000);
  await stores.outbox.markFailed(retried, { retry: true, notBefore: later, error: "busy" });
  await stores.outbox.markFailed(failed, { retry: false, notBefore: later, error: "gone" });
  expectEqual(await stores.outbox.statusOf(retried), "queued", "a retry");
  expectEqual(await stores.outbox.statusOf(failed), "failed", "a permanent failure");
  expectEqual((await stores.outbox.outbound(retried)).lastError, "busy", "the error");
  clock.advance(30_000);
  const claimed = await stores.outbox.claim(undefined);
  expectEqual(claimed.map((row) => row.id), [retried], "only the retry comes back");
}

async function sentReadsBack({ stores }: ContractSubject): Promise<void> {
  const id = await queued(stores.outbox, "k");
  await stores.outbox.claim(id);
  await stores.outbox.markSent(id, "guid-9", new Date());
  const outbound = await stores.outbox.outbound(id);
  expectEqual(outbound.status, "sent", "the status");
  expectEqual(outbound.deliveredId, "guid-9", "the delivered id");
  expectEqual(outbound.lastError, null, "no error");
}

async function destinationRemembers({ stores }: ContractSubject): Promise<void> {
  const conversationId = await stores.outbox.conversationWith([KAI]);
  const before = await stores.outbox.destination(conversationId);
  expectEqual(before.introduced, false, "not introduced yet");
  expectEqual(before.chatId, undefined, "no chat yet");
  expectEqual(before.handles, [KAI], "the handles");
  await stores.outbox.saveChatId(conversationId, `any;-;${KAI}`);
  await stores.outbox.markIntroduced(conversationId);
  const after = await stores.outbox.destination(conversationId);
  expectEqual(after.introduced, true, "introduced");
  expectEqual(after.chatId, `any;-;${KAI}`, "the chat id");
}

async function sentMessage(subject: ContractSubject, deliveredId: string) {
  const outbox = subject.stores.outbox;
  const conversationId = await outbox.conversationWith([KAI, JO]);
  const id = await outbox.enqueue({ conversationId, parts: HI, idempotencyKey: deliveredId });
  await outbox.claim(id);
  await outbox.markSent(id, deliveredId, new Date());
  return { id, conversationId };
}

async function queued(outbox: OutboxStore, key: string): Promise<string> {
  const conversationId = await outbox.conversationWith([KAI]);
  return outbox.enqueue({ conversationId, parts: HI, idempotencyKey: key });
}

async function recorded(inbox: InboxStore, event: Inbound) {
  const result = await inbox.record(event);
  if (result === null) {
    throw new Error(`${event.messageId} was not recorded`);
  }
  return result;
}

function groupText(sender: string, messageId: string): Inbound {
  return { chatId: GROUP_CHAT, isGroup: true, messageId, sender, parts: textParts() };
}

function dmText(sender: string, messageId: string): Inbound {
  const chatId = `any;-;${sender}`;
  return { chatId, isGroup: false, messageId, sender, parts: textParts() };
}

function textParts(): Inbound["parts"] {
  return [{ type: "text", value: "hi" }];
}

function expectTrue(value: boolean, what: string): void {
  if (!value) {
    throw new Error(`expected ${what}`);
  }
}

function expectEqual(actual: unknown, expected: unknown, what: string): void {
  const got = canonical(actual);
  const wanted = canonical(expected);
  if (got !== wanted) {
    throw new Error(`${what}: expected ${wanted}, got ${got}`);
  }
}

function canonical(value: unknown): string {
  if (value === undefined) {
    return "undefined";
  }
  return JSON.stringify(sortedKeys(value));
}

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortedKeys);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const entries = Object.entries(value).sort(byKey);
  return Object.fromEntries(entries.map(([key, inner]) => [key, sortedKeys(inner)]));
}

function byKey(left: [string, unknown], right: [string, unknown]): number {
  if (left[0] < right[0]) {
    return -1;
  }
  if (left[0] > right[0]) {
    return 1;
  }
  return 0;
}
