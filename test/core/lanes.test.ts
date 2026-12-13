import { test } from "node:test";
import assert from "node:assert/strict";
import { Lanes } from "../../src/core/index.js";

type Job = { chat: string; id: string };

class Gate {
  private release: (() => void) | null = null;
  readonly opened: Promise<void>;

  constructor() {
    this.opened = new Promise(this.keep);
  }

  open() {
    if (this.release) {
      this.release();
    }
  }

  private readonly keep = (resolve: () => void) => {
    this.release = resolve;
  };
}

class Recorder {
  readonly started: string[] = [];
  readonly finished: string[] = [];
  readonly gates = new Map<string, Gate>();
  readonly failures: string[] = [];

  hold(id: string) {
    const gate = new Gate();
    this.gates.set(id, gate);
    return gate;
  }

  handle = async (job: Job) => {
    this.started.push(job.id);
    const gate = this.gates.get(job.id);
    if (gate) {
      await gate.opened;
    }
    if (job.id.startsWith("boom")) {
      throw new Error(job.id);
    }
    this.finished.push(job.id);
  };

  failed = (job: Job) => {
    this.failures.push(job.id);
  };
}

function chatOf(job: Job) {
  return job.chat;
}

function lanesFor(recorder: Recorder, limit = 8) {
  return new Lanes<Job>({
    limit,
    keyOf: chatOf,
    handle: recorder.handle,
    onError: recorder.failed,
  });
}

async function tick() {
  await new Promise(setImmediate);
}

test("a slow chat doesn't hold up another chat", async () => {
  const recorder = new Recorder();
  const lanes = lanesFor(recorder);
  const slow = recorder.hold("a1");
  lanes.add({ chat: "a", id: "a1" });
  lanes.add({ chat: "b", id: "b1" });
  await tick();
  assert.deepEqual(recorder.finished, ["b1"]);
  slow.open();
  await lanes.idle();
  assert.deepEqual(recorder.finished, ["b1", "a1"]);
});

test("one chat's events run one at a time, in order", async () => {
  const recorder = new Recorder();
  const lanes = lanesFor(recorder);
  const first = recorder.hold("a1");
  lanes.add({ chat: "a", id: "a1" });
  lanes.add({ chat: "a", id: "a2" });
  lanes.add({ chat: "a", id: "a3" });
  await tick();
  assert.deepEqual(recorder.started, ["a1"]);
  first.open();
  await lanes.idle();
  assert.deepEqual(recorder.finished, ["a1", "a2", "a3"]);
});

test("no more chats run at once than the limit, and the rest wait their turn", async () => {
  const recorder = new Recorder();
  const lanes = lanesFor(recorder, 2);
  const a = recorder.hold("a1");
  const b = recorder.hold("b1");
  lanes.add({ chat: "a", id: "a1" });
  lanes.add({ chat: "b", id: "b1" });
  lanes.add({ chat: "c", id: "c1" });
  await tick();
  assert.deepEqual(recorder.started, ["a1", "b1"]);
  assert.equal(lanes.running, 2);
  b.open();
  await tick();
  assert.deepEqual(recorder.started, ["a1", "b1", "c1"]);
  a.open();
  await lanes.idle();
  assert.deepEqual(recorder.finished.sort(), ["a1", "b1", "c1"]);
});

test("a failing event is reported and the chat keeps going", async () => {
  const recorder = new Recorder();
  const lanes = lanesFor(recorder);
  lanes.add({ chat: "a", id: "boom" });
  lanes.add({ chat: "a", id: "a2" });
  await lanes.idle();
  assert.deepEqual(recorder.failures, ["boom"]);
  assert.deepEqual(recorder.finished, ["a2"]);
});
