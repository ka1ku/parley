import assert from "node:assert/strict";
import { test } from "node:test";
import { createReporter } from "../../src/core/index.js";

const OFFLINE = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
const STRIPE_OFFLINE = { type: "StripeConnectionError", message: "could not connect" };

class Clock {
  now = 1_000;

  read = () => {
    return this.now;
  };
}

class Lines {
  readonly lines: string[] = [];

  add = (line: string) => {
    this.lines.push(line);
  };
}

test("one reporter logs an outage once going down and once coming back", () => {
  const log = new Lines();
  const clock = new Clock();
  const reporter = createReporter({ log: log.add, now: clock.read });
  reporter.report("outbox drain", OFFLINE);
  reporter.report("payout p1", OFFLINE);
  clock.now = 31_000;
  reporter.recovered();
  reporter.recovered();
  assert.deepEqual(log.lines, [
    "offline (ECONNRESET) in outbox drain: retrying quietly until the network is back",
    "back online after 30s (outbox drain, payout p1 retried)",
  ]);
});

test("a reporter knows the connection error types it was given", () => {
  const plain = createReporter();
  const withStripe = createReporter({ connectionErrorTypes: ["StripeConnectionError"] });
  assert.equal(plain.isOffline(OFFLINE), true);
  assert.equal(plain.isOffline(STRIPE_OFFLINE), false);
  assert.equal(withStripe.isOffline(STRIPE_OFFLINE), true);
  assert.equal(withStripe.isOffline(new Error("duplicate key")), false);
});
