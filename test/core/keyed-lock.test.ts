import { test } from "node:test";
import assert from "node:assert/strict";
import { KeyedLock } from "../../src/core/index.js";

class Steps {
  readonly order: string[] = [];
  inside = 0;
  mostInside = 0;

  async hold(lock: KeyedLock, key: string, name: string) {
    const release = await lock.acquire(key);
    this.inside += 1;
    this.mostInside = Math.max(this.mostInside, this.inside);
    this.order.push(`${name} in`);
    await new Promise(setImmediate);
    this.order.push(`${name} out`);
    this.inside -= 1;
    release();
  }
}

test("holders of one key take turns in the order they asked", async () => {
  const lock = new KeyedLock();
  const steps = new Steps();
  await Promise.all([
    steps.hold(lock, "kai", "a"),
    steps.hold(lock, "kai", "b"),
    steps.hold(lock, "kai", "c"),
  ]);
  assert.deepEqual(steps.order, ["a in", "a out", "b in", "b out", "c in", "c out"]);
  assert.equal(steps.mostInside, 1);
});

test("different keys don't wait for each other", async () => {
  const lock = new KeyedLock();
  const steps = new Steps();
  await Promise.all([steps.hold(lock, "kai", "a"), steps.hold(lock, "dillon", "b")]);
  assert.equal(steps.mostInside, 2);
});

test("a key can be taken again after everyone let go", async () => {
  const lock = new KeyedLock();
  const release = await lock.acquire("kai");
  release();
  const again = await lock.acquire("kai");
  again();
});
