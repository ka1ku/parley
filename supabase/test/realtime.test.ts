import assert from "node:assert/strict";
import { test } from "node:test";
import type { Reporter } from "@parley/core";
import {
  outboxWakeup,
  RealtimeWakeups,
  type Change,
  type ChangeChannel,
  type ChangeFilter,
  type ChangeSource,
  type StatusListener,
  type Wakeup,
} from "../src/index";

const RETRY_MS = 5;

type Listener = { filter: ChangeFilter; callback: (change: Change) => void };

class FakeChannel implements ChangeChannel {
  readonly listeners: Listener[] = [];
  status: StatusListener | null = null;
  removed = false;

  on(
    type: "postgres_changes",
    filter: ChangeFilter,
    callback: (change: Change) => void,
  ): ChangeChannel {
    this.listeners.push({ filter, callback });
    return this;
  }

  subscribe(callback: StatusListener): ChangeChannel {
    this.status = callback;
    return this;
  }

  insertInto(table: string, row: Record<string, unknown> = {}): void {
    for (const listener of this.listeners) {
      if (listener.filter.table === table) {
        listener.callback({ new: row });
      }
    }
  }

  report(status: string, error?: Error): void {
    if (this.status === null) {
      throw new Error("not subscribed");
    }
    this.status(status, error);
  }
}

class FakeSource implements ChangeSource {
  readonly channels: FakeChannel[] = [];

  channel(): ChangeChannel {
    const channel = new FakeChannel();
    this.channels.push(channel);
    return channel;
  }

  async removeChannel(channel: ChangeChannel): Promise<unknown> {
    if (channel instanceof FakeChannel) {
      channel.removed = true;
    }
    return "ok";
  }

  latest(): FakeChannel {
    const channel = this.channels.at(-1);
    if (!channel) {
      throw new Error("no channel opened");
    }
    return channel;
  }
}

const NEW_GAME_EVENTS: ChangeFilter = { event: "INSERT", schema: "public", table: "game_events" };

class Counts {
  games = 0;
  outbox = 0;
  failGames = false;

  readonly drainGames = async (): Promise<void> => {
    this.games += 1;
    if (this.failGames) {
      throw Object.assign(new Error("games drain broke"), { code: "ECONNRESET" });
    }
  };

  readonly drainOutbox = async (): Promise<void> => {
    this.outbox += 1;
  };
}

class GamesWakeup implements Wakeup {
  readonly label = "games (realtime)";
  readonly filter = NEW_GAME_EVENTS;

  constructor(private readonly counts: Counts) {}

  wake = (): Promise<void> => {
    return this.counts.drainGames();
  };

  catchUp = (): Promise<void> => {
    return this.counts.drainGames();
  };
}

class QuietReporter implements Reporter {
  readonly labels: string[] = [];

  report = (label: string): void => {
    this.labels.push(label);
  };

  recovered = (): void => {};

  isOffline = (): boolean => {
    return false;
  };
}

class Log {
  readonly lines: string[] = [];

  readonly add = (line: string): void => {
    this.lines.push(line);
  };
}

function setUp() {
  const source = new FakeSource();
  const counts = new Counts();
  const log = new Log();
  const reporter = new QuietReporter();
  const wakeups = new RealtimeWakeups(
    source,
    [new GamesWakeup(counts), outboxWakeup(counts.drainOutbox)],
    { retryMs: RETRY_MS, log: log.add, reporter },
  );
  return { source, counts, lines: log.lines, wakeups, reported: reporter.labels };
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("a new game event wakes the games drain and a queued text wakes the outbox", async () => {
  const { source, counts, wakeups } = setUp();
  wakeups.start();
  const channel = source.latest();

  channel.insertInto("game_events");
  assert.equal(counts.games, 1);
  assert.equal(counts.outbox, 0);

  channel.insertInto("messages");
  assert.equal(counts.games, 1);
  assert.equal(counts.outbox, 1);
  await wakeups.stop();
});

test("only queued texts wake the outbox", () => {
  const { source, wakeups } = setUp();
  wakeups.start();
  const messages = source.latest().listeners.find((it) => it.filter.table === "messages");

  assert.equal(messages?.filter.filter, "status=eq.queued");
  assert.equal(messages?.filter.event, "INSERT");
});

test("subscribing drains both once so nothing missed while down waits for a poll", async () => {
  const { source, counts, wakeups } = setUp();
  wakeups.start();
  source.latest().report("SUBSCRIBED");

  assert.equal(wakeups.isConnected(), true);
  assert.equal(counts.games, 1);
  assert.equal(counts.outbox, 1);
  await wakeups.stop();
});

test("a channel error never throws, logs once and resubscribes on a fresh channel", async () => {
  const { source, lines, wakeups } = setUp();
  wakeups.start();
  const first = source.latest();
  first.report("SUBSCRIBED");

  assert.doesNotThrow(() => first.report("CHANNEL_ERROR", new Error("socket closed")));
  first.report("TIMED_OUT");
  first.report("CHANNEL_ERROR");
  assert.equal(wakeups.isConnected(), false);
  assert.equal(lines.filter((line) => line.startsWith("realtime down")).length, 1);

  await waitFor(RETRY_MS * 4);
  assert.equal(first.removed, true);
  const second = source.latest();
  assert.notEqual(second, first);

  second.report("SUBSCRIBED");
  assert.equal(wakeups.isConnected(), true);
  assert.equal(lines.filter((line) => line.startsWith("realtime back")).length, 1);
  await wakeups.stop();
});

test("a failing drain from a wake-up is reported, not thrown", async () => {
  const { source, counts, wakeups, reported } = setUp();
  counts.failGames = true;
  wakeups.start();

  assert.doesNotThrow(() => source.latest().insertInto("game_events"));
  await waitFor(1);
  assert.equal(counts.games, 1);
  assert.deepEqual(reported, ["games (realtime)"]);
  await wakeups.stop();
});

test("after stop, statuses from the old channel are ignored and nothing reopens", async () => {
  const { source, wakeups } = setUp();
  wakeups.start();
  const channel = source.latest();
  await wakeups.stop();

  channel.report("CLOSED");
  await waitFor(RETRY_MS * 4);
  assert.equal(channel.removed, true);
  assert.equal(source.channels.length, 1);
});
