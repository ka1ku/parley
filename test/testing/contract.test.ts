import { test } from "node:test";
import { MemoryStore } from "../../src/core/index.js";
import { CORE_STORE_CONTRACT, TestClock, type ContractSubject } from "../../src/testing/index.js";

for (const contractCase of CORE_STORE_CONTRACT) {
  test(`memory store contract: ${contractCase.name}`, async () => {
    await contractCase.run(memorySubject());
  });
}

function memorySubject(): ContractSubject {
  const clock = new TestClock();
  const store = new MemoryStore({ now: clock.read });
  const stores = { inbox: store, people: store, outbox: store };
  return { stores, clock, addPerson: new People(store).add };
}

class People {
  constructor(private readonly store: MemoryStore) {}

  readonly add = (handle: string, name: string | null): void => {
    this.store.people.set(handle, { handle, name });
  };
}
