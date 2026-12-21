import test from "node:test";
import assert from "node:assert/strict";

// Ensure auth.ts startup guard accepts a test secret.
process.env.JWT_SECRET = "test-secret-key-that-is-at-least-32-chars-long";

const { orgHasAccess, RENEWAL_GRACE_DAYS } = await import("./auth.js");
const { createRateLimiter } = await import("./rateLimit.js");

const DAY = 24 * 60 * 60 * 1000;

test("orgHasAccess allows unexpired trialing org", () => {
  const now = Date.now();
  assert.equal(
    orgHasAccess({
      plan_status: "trialing",
      trial_ends_at: new Date(now + 2 * DAY).toISOString(),
      current_period_end: null,
    }, now),
    true
  );
});

test("orgHasAccess allows pending_review org with unexpired trial", () => {
  const now = Date.now();
  assert.equal(
    orgHasAccess({
      plan_status: "pending_review",
      trial_ends_at: new Date(now + DAY).toISOString(),
      current_period_end: null,
    }, now),
    true
  );
});

test("orgHasAccess denies expired trial without paid period", () => {
  const now = Date.now();
  assert.equal(
    orgHasAccess({
      plan_status: "trialing",
      trial_ends_at: new Date(now - DAY).toISOString(),
      current_period_end: null,
    }, now),
    false
  );
});

test("orgHasAccess allows active org within grace period and denies after", () => {
  const now = Date.now();
  assert.equal(
    orgHasAccess({
      plan_status: "active",
      trial_ends_at: new Date(now - 30 * DAY).toISOString(),
      current_period_end: new Date(now - (RENEWAL_GRACE_DAYS - 1) * DAY).toISOString(),
    }, now),
    true
  );
  assert.equal(
    orgHasAccess({
      plan_status: "active",
      trial_ends_at: new Date(now - 30 * DAY).toISOString(),
      current_period_end: new Date(now - (RENEWAL_GRACE_DAYS + 1) * DAY).toISOString(),
    }, now),
    false
  );
});

test("orgHasAccess denies canceled org", () => {
  const now = Date.now();
  assert.equal(
    orgHasAccess({
      plan_status: "canceled",
      trial_ends_at: new Date(now + 10 * DAY).toISOString(),
      current_period_end: new Date(now + 10 * DAY).toISOString(),
    }, now),
    false
  );
});

test("createRateLimiter blocks after max hits within window", () => {
  const isLimited = createRateLimiter({ max: 2, windowMs: 60_000 });
  assert.equal(isLimited("1.2.3.4"), false);
  assert.equal(isLimited("1.2.3.4"), false);
  assert.equal(isLimited("1.2.3.4"), true);
  assert.equal(isLimited("5.6.7.8"), false);
});
