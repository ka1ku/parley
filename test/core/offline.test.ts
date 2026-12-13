import assert from "node:assert/strict";
import { test } from "node:test";
import { ErrorUtils, Outage } from "../../src/core/index.js";

const STRIPE = ["StripeConnectionError"];

const SUPABASE_DNS = {
  message: "TypeError: fetch failed",
  details: "Caused by: Error: getaddrinfo ENOTFOUND example.supabase.co (ENOTFOUND)",
  hint: "",
  code: "",
};

test("finds the network code in a Supabase fetch failure", () => {
  assert.equal(ErrorUtils.networkErrorCode(SUPABASE_DNS), "ENOTFOUND");
});

test("finds the network code in an error's cause", () => {
  const cause = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  assert.equal(ErrorUtils.networkErrorCode(new TypeError("fetch failed", { cause })), "ECONNRESET");
});

test("knows a Stripe connection error", () => {
  const stripe = { type: "StripeConnectionError" };
  assert.equal(ErrorUtils.networkErrorCode(stripe, STRIPE), "StripeConnectionError");
  assert.equal(ErrorUtils.networkErrorCode(stripe), null);
});

test("leaves ordinary errors alone", () => {
  assert.equal(ErrorUtils.networkErrorCode(new Error("payment has no intent")), null);
  assert.equal(ErrorUtils.networkErrorCode({ message: "duplicate key", code: "23505" }), null);
});

test("an outage logs once going down and once coming back", () => {
  const lines: string[] = [];
  let now = 0;
  const outage = new Outage(
    (line) => lines.push(line),
    () => now,
  );
  outage.report("games", "ENOTFOUND");
  outage.report("outbox drain", "ENOTFOUND");
  outage.report("games", "ECONNRESET");
  now = 42_000;
  outage.recovered();
  outage.recovered();
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? "", /offline \(ENOTFOUND\) in games/);
  assert.equal(lines[1], "back online after 42s (games, outbox drain retried)");
});
