import { test } from "node:test";
import { CORE_STORE_CONTRACT, TestClock, type ContractSubject } from "@parley/testing";
import { SupabaseInbox, SupabaseOutbox, SupabasePeople } from "../src/index";
import { FakeSupabase } from "../src/testing/index";

const ANSWERED = CORE_STORE_CONTRACT.filter((contractCase) => !contractCase.distinctGroups);

for (const contractCase of ANSWERED) {
  test(`supabase store contract: ${contractCase.name}`, async () => {
    await contractCase.run(supabaseSubject());
  });
}

function supabaseSubject(): ContractSubject {
  const clock = new TestClock();
  const db = new FakeSupabase({}, { now: clock.read });
  const client = db.asClient();
  const stores = {
    inbox: new SupabaseInbox(client),
    people: new SupabasePeople(client),
    outbox: new SupabaseOutbox(client),
  };
  return { stores, clock, addPerson: new People(db).add };
}

class People {
  constructor(private readonly db: FakeSupabase) {}

  readonly add = (handle: string, name: string | null): void => {
    this.db.world.people.push({ handle, name });
  };
}
