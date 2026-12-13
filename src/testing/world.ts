import {
  MemoryStore,
  type ActionStore,
  type InboxStore,
  type OutboxStore,
  type PeopleStore,
} from "../core/index.js";
import {
  MemoryAccessStore,
  MemoryDraftStore,
  MemoryGroupStore,
  MemoryNameStore,
  type AccessStore,
  type DraftStore,
  type GroupStore,
  type NameStore,
} from "../plugins/index.js";
import { DEFAULT_GROUP_CHAT } from "./inbounds.js";
import { recordCalls } from "./record-calls.js";

export type WorldStores = {
  inbox: InboxStore & ActionStore;
  people: PeopleStore;
  outbox: OutboxStore;
  drafts: DraftStore;
  names: NameStore;
  groups: GroupStore;
  access: AccessStore;
};

export type MemoryWorld = {
  store: MemoryStore;
  drafts: MemoryDraftStore;
  names: MemoryNameStore;
  groups: MemoryGroupStore;
  access: MemoryAccessStore;
  calls: string[];
  stores: WorldStores;
};

export type WorldSetup = {
  now?: () => number;
  people?: { handle: string; name: string | null }[];
  groups?: Record<string, string>;
};

const CORE_LABEL = "core";

export function memoryWorld(setup: WorldSetup = {}): MemoryWorld {
  const store = new MemoryStore({ now: setup.now });
  store.addGroup(DEFAULT_GROUP_CHAT);
  seedGroups(store, setup.groups);
  seedPeople(store, setup.people);
  const drafts = new MemoryDraftStore();
  const names = new MemoryNameStore(store.people);
  const groups = new MemoryGroupStore(store);
  const access = new MemoryAccessStore();
  const calls: string[] = [];
  const core = recordCalls(store, CORE_LABEL, calls);
  const stores: WorldStores = {
    inbox: core,
    people: core,
    outbox: core,
    drafts: recordCalls(drafts, "drafts", calls),
    names: recordCalls(names, "names", calls),
    groups: recordCalls(groups, "groups", calls),
    access: recordCalls(access, "access", calls),
  };
  return { store, drafts, names, groups, access, calls, stores };
}

function seedGroups(store: MemoryStore, groups: Record<string, string> | undefined): void {
  if (groups === undefined) {
    return;
  }
  for (const [chatId, conversationId] of Object.entries(groups)) {
    if (store.conversationOfChat(chatId) === null) {
      store.addGroup(chatId, conversationId);
    }
  }
}

function seedPeople(store: MemoryStore, people: WorldSetup["people"]): void {
  if (people === undefined) {
    return;
  }
  for (const person of people) {
    store.people.set(person.handle, { handle: person.handle, name: person.name });
  }
}
