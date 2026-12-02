import assert from "node:assert/strict";
import { test } from "node:test";
import type { Inbound } from "@parley/core";
import type { Draft } from "@parley/plugins";
import { peopleNames, supabaseStores } from "../src/index";
import { FakeSupabase, GROUP_CONVERSATION } from "../src/testing/index";

const [KAI, JO] = ["+15550001111", "+15550002222"];
const GROUP = "any;+;group1";
const ASKER = { chatId: GROUP, handle: KAI };
const NOW = Date.parse("2026-11-30T10:00:00Z");
const DRAFT: Draft = {
  command: "bet",
  known: { what: "it rains" },
  asking: "amount",
  question: "how much?",
  turns: [],
  misses: 0,
};

function inbound(over: Partial<Inbound> = {}): Inbound {
  return {
    chatId: GROUP,
    isGroup: true,
    messageId: "guid-in-1",
    sender: KAI,
    parts: [{ type: "text", value: "parley hi" }],
    ...over,
  };
}

function setUp(world: ConstructorParameters<typeof FakeSupabase>[0] = {}) {
  const db = new FakeSupabase(world);
  return { db, stores: supabaseStores(db.asClient()) };
}

test("supabase stores: an inbound text is recorded through record_inbound", async () => {
  const { db, stores } = setUp();
  const recorded = await stores.inbox.record(inbound());
  assert.deepEqual(recorded, { messageId: "in-1", conversationId: GROUP_CONVERSATION });
  assert.deepEqual(db.calls, ["rpc record_inbound"]);
  assert.deepEqual(Object.keys(db.recorded[0] ?? {}).sort(), [
    "p_chat_id",
    "p_is_group",
    "p_message_id",
    "p_parts",
    "p_sender_handle",
  ]);
});

test("supabase stores: a reaction finds the sent message and its action", async () => {
  const outbound = { "out-1": { guid: "guid-1", parts: [{ type: "text", value: "react" }] } };
  const { stores } = setUp({ outbound });
  await stores.inbox.attach("out-1", "game.react", { game: "g1" });
  await stores.inbox.attach("out-1", "other", {});
  assert.deepEqual(await stores.inbox.reactedTo("guid-1"), {
    conversationId: GROUP_CONVERSATION,
    action: { name: "game.react", data: { game: "g1" } },
  });
  assert.deepEqual(await stores.inbox.sentParts("guid-1"), [{ type: "text", value: "react" }]);
  assert.equal(await stores.inbox.reactedTo("guid-unknown"), null);
});

test("supabase stores: the last group of a sender comes from their group texts", async () => {
  const { stores } = setUp();
  assert.equal(await stores.inbox.lastGroupOf(KAI), null);
  await stores.inbox.record(inbound());
  assert.equal(await stores.inbox.lastGroupOf(KAI), GROUP_CONVERSATION);
});

test("supabase stores: names skip the query when nobody is asked for", async () => {
  const people = [
    { handle: KAI, name: "Kai" },
    { handle: JO, name: null },
  ];
  const { db, stores } = setUp({ people });
  assert.deepEqual(await stores.people.names([]), {});
  assert.deepEqual(db.calls, []);
  assert.deepEqual(await stores.people.names([KAI, JO, KAI]), { [KAI]: "Kai" });
  assert.deepEqual(db.calls, ["from people"]);
  assert.deepEqual(await peopleNames(db.asClient(), [JO]), {});
});

test("supabase stores: a draft is saved, found, listed while waiting and dropped", async () => {
  const { stores } = setUp();
  const expiresAt = NOW + 10 * 60_000;
  await stores.drafts.save(ASKER, DRAFT, expiresAt);
  assert.deepEqual(await stores.drafts.open(ASKER), { draft: DRAFT, expiresAt });
  assert.deepEqual(await stores.drafts.waiting(NOW), [ASKER]);
  await stores.drafts.drop(ASKER);
  assert.equal(await stores.drafts.open(ASKER), null);
});

test("supabase stores: name asks, turns and a chosen name land on the person", async () => {
  const { db, stores } = setUp();
  assert.equal(await stores.names.person(KAI), null);
  await stores.names.rememberAsking(KAI, NOW, 1);
  await stores.names.countTurn(KAI, 2);
  await stores.names.setName(KAI, "Kai", NOW);
  await stores.names.learn([{ handle: KAI, name: "Not Kai" }, { handle: JO, name: "Jo" }]);
  assert.deepEqual(await stores.names.person(KAI), {
    name: "Kai",
    askedNameAt: NOW,
    nameAsks: 1,
    turnsSinceAsk: 2,
  });
  assert.equal(db.world.people.find((person) => person.handle === JO)?.name, "Jo");
});

test("supabase stores: groups are found, synced, removed and welcomed back", async () => {
  const { db, stores } = setUp({ knownChats: [GROUP] });
  assert.equal(await stores.groups.conversationOfChat(GROUP), GROUP_CONVERSATION);
  assert.equal(await stores.groups.conversationOfChat("any;+;other"), null);
  await stores.groups.syncMembers(GROUP, [KAI, JO]);
  assert.deepEqual(db.world.syncedMembers[GROUP], [KAI, JO]);
  await stores.groups.markRemoved(GROUP);
  assert.deepEqual(await stores.groups.removedChats(), [GROUP]);
  await stores.groups.markBack(GROUP);
  assert.deepEqual(await stores.groups.removedChats(), []);
  assert.equal(await stores.groups.groupConversation(GROUP), GROUP_CONVERSATION);
});

test("supabase stores: the access mode and who's allowed come from the database", async () => {
  const { stores } = setUp({ releaseMode: "beta", allowed: [KAI] });
  assert.equal(await stores.access.mode(), "beta");
  assert.equal(await stores.access.allows(GROUP, KAI), true);
  assert.equal(await stores.access.allows(GROUP, JO), false);
});
