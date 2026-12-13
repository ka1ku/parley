import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryStore, type Membership, type Part, type Plugin, type Roster } from "../../src/core/index.js";
import {
  access,
  groups,
  MemoryAccessStore,
  MemoryGroupStore,
  type GroupsOptions,
} from "../../src/plugins/index.js";
import { GROUP, Inbounds, JO, KAI, SAM, TestClock, worldWith } from "./world.js";

const HELLO: Part[] = [{ type: "text", value: "hello group" }];
const OTHER = "chat-group-2";
const START = Date.parse("2026-11-30T10:00:00Z");

class ScriptedRoster implements Roster {
  current: Membership[] = [];

  memberships = async (): Promise<Membership[]> => {
    return this.current.map((membership) => ({ ...membership }));
  };
}

function groupsWorld(roster: Roster | null, more: GroupsSetup = {}) {
  const clock = new TestClock(START);
  const store = new MemoryStore({ now: clock.read });
  const groupStore = new MemoryGroupStore(store);
  const plugin = groups<object>({ store: groupStore, roster, introduction: HELLO, ...more });
  const plugins: Plugin<object>[] = [plugin, ...extraPlugins(more)];
  const world = worldWith<object>(plugins, { clock, store });
  return { ...world, plugin, groupStore, inbound: new Inbounds() };
}

type GroupsSetup = Partial<GroupsOptions> & { gate?: Plugin<object> };

function extraPlugins(more: GroupsSetup): Plugin<object>[] {
  if (more.gate === undefined) {
    return [];
  }
  return [more.gate];
}

function joined(chatId: string, members: string[]): Membership {
  return { chatId, joined: true, members };
}

function left(chatId: string, members: string[]): Membership {
  return { chatId, joined: false, members };
}

test("groups: a new group's first text records a joined part and greets it once", async () => {
  const { bot, said, store, transport, inbound } = groupsWorld(null);
  await bot.handle(inbound.group(KAI, "anyone up"));
  await bot.handle(inbound.group(JO, "me"));
  assert.deepEqual(said(), ["hello group"]);
  assert.equal(transport.sends[0]?.target.chatId, GROUP);
  const recorded = store.messages.filter((message) => message.direction === "in");
  assert.deepEqual(recorded.map((message) => message.parts), [[{ type: "joined" }]]);
});

test("groups: a group the store already knows isn't greeted", async () => {
  const { bot, said, store, inbound } = groupsWorld(null);
  store.addGroup(GROUP);
  await bot.handle(inbound.group(KAI, "anyone up"));
  assert.deepEqual(said(), []);
  assert.deepEqual(store.messages, []);
});

test("groups: the first read is a baseline, then joins welcome and removals mark", async () => {
  const roster = new ScriptedRoster();
  roster.current = [joined(GROUP, [KAI, JO])];
  const { plugin, said, groupStore, clock } = groupsWorld(roster);
  await plugin.check();
  assert.deepEqual(said(), []);
  roster.current = [left(GROUP, [KAI, JO]), joined(OTHER, [SAM])];
  clock.advance(1000);
  await plugin.check();
  assert.deepEqual(said(), ["hello group"]);
  assert.deepEqual([...groupStore.removed], [GROUP]);
  assert.deepEqual(groupStore.synced, [{ chatId: OTHER, handles: [SAM] }]);
});

test("groups: a removed group the bot is in again at start is welcomed back", async () => {
  const roster = new ScriptedRoster();
  roster.current = [joined(GROUP, [KAI])];
  const { plugin, said, groupStore } = groupsWorld(roster);
  groupStore.removed.add(GROUP);
  await plugin.check();
  assert.deepEqual(said(), ["hello group"]);
  assert.deepEqual([...groupStore.removed], []);
});

test("groups: members sync on the first event after a start, then only on change", async () => {
  const roster = new ScriptedRoster();
  roster.current = [joined(GROUP, [KAI, JO])];
  const { bot, plugin, groupStore, store, inbound } = groupsWorld(roster);
  store.addGroup(GROUP);
  await plugin.check();
  await bot.handle(inbound.group(KAI, "anyone up"));
  await bot.handle(inbound.group(JO, "me"));
  await plugin.check();
  roster.current = [joined(GROUP, [KAI, JO, SAM])];
  await plugin.check();
  assert.deepEqual(groupStore.synced, [
    { chatId: GROUP, handles: [KAI, JO] },
    { chatId: GROUP, handles: [KAI, JO, SAM] },
  ]);
});

test("groups: a group introduced lately isn't introduced again", async () => {
  const roster = new ScriptedRoster();
  const { bot, plugin, said, clock, inbound } = groupsWorld(roster, {
    introducedLatelyMs: 60_000,
  });
  await plugin.check();
  await bot.handle(inbound.group(KAI, "anyone up"));
  roster.current = [joined(GROUP, [KAI])];
  await plugin.check();
  assert.deepEqual(said(), ["hello group"]);
  clock.advance(60_000);
  roster.current = [left(GROUP, [KAI])];
  await plugin.check();
  roster.current = [joined(GROUP, [KAI])];
  await plugin.check();
  assert.deepEqual(said(), ["hello group", "hello group"]);
});

test("groups: a join the gate refuses gets no welcome", async () => {
  const roster = new ScriptedRoster();
  const accessStore = new MemoryAccessStore();
  accessStore.currentMode = "beta";
  accessStore.allowed.add(SAM);
  const gate = access<object>({ store: accessStore });
  const { plugin, said } = groupsWorld(roster, { gate });
  await gate.refresh();
  await plugin.check();
  roster.current = [joined(GROUP, [KAI, JO]), joined(OTHER, [KAI, SAM])];
  await plugin.check();
  assert.deepEqual(said(), ["hello group"]);
});
