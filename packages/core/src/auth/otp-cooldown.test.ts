import assert from "node:assert";
import { randomUUID } from "node:crypto";
import test from "node:test";
import * as db from "@nawadi/db";
import { eq } from "drizzle-orm";
import {
  claimOtpCooldown,
  OTP_RESEND_COOLDOWN_SECONDS,
  otpCooldownKey,
  releaseOtpCooldown,
} from "./otp-cooldown.ts";

const pgUri =
  process.env.PGURI ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

// Two connections and no surrounding transaction, as two simultaneous
// requests have. The rows this test writes are removed at the end.
test("of two simultaneous claims on two connections exactly one wins", async (t) => {
  const migration = db.createDatabase({ connectionString: pgUri, max: 1 });
  try {
    await db.migrateDatabase(migration);
  } finally {
    await migration.$client.end();
  }
  const first = db.createDatabase({ connectionString: pgUri, max: 1 });
  const second = db.createDatabase({ connectionString: pgUri, max: 1 });
  const email = `Tegelijk.${randomUUID()}@Example.com`;
  t.after(async () => {
    await first
      .delete(db.schema.betterAuthRateLimit)
      .where(eq(db.schema.betterAuthRateLimit.key, otpCooldownKey(email)));
    await first.$client.end();
    await second.$client.end();
  });

  for (let round = 0; round < 3; round++) {
    const now = Date.now() + round * OTP_RESEND_COOLDOWN_SECONDS * 1000;
    const claims = await Promise.all([
      claimOtpCooldown(first, email, now),
      claimOtpCooldown(second, email.toLowerCase(), now),
    ]);
    assert.strictEqual(claims.filter(Boolean).length, 1, `round ${round}`);
    // Inside the minute nobody else gets it.
    assert.strictEqual(
      await claimOtpCooldown(first, email, now + 59_000),
      null,
    );
  }

  // A released claim can be taken again at once.
  const later = Date.now() + 10 * OTP_RESEND_COOLDOWN_SECONDS * 1000;
  const claim = await claimOtpCooldown(first, email, later);
  assert.ok(claim);
  await releaseOtpCooldown(second, claim);
  assert.ok(await claimOtpCooldown(second, email, later + 1));
});

test("the cooldown key does not contain the address and cannot match Better Auth's keys", () => {
  const key = otpCooldownKey("Zeiler@Example.com");
  assert.strictEqual(key, otpCooldownKey("zeiler@example.com"));
  assert.match(key, /^otp-cooldown:[0-9a-f]{64}$/);
  // Better Auth's limiter keys are `<ip>|<path>`.
  assert.ok(!key.includes("|"));
});
