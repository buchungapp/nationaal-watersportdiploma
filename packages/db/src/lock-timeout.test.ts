import assert from "node:assert";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";
import {
  applyLockTimeout,
  formatLockTimeout,
  LockTimeoutNotActiveError,
  parseLockTimeout,
  verifyLockTimeout,
  verifyLockTimeoutStillActive,
} from "./lock-timeout.ts";
import { redact } from "./programs/migrate.ts";

// The migrate command's --lock-timeout: set on the connection that runs the
// migration and verified there, because a connection pooler drops startup
// options such as PGOPTIONS silently.

const pgUri =
  process.env.PGURI ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

async function withPool(
  lockTimeoutMs: number | undefined,
  job: (pool: pg.Pool) => Promise<void>,
) {
  const pool = new pg.Pool({ connectionString: pgUri, max: 1 });
  if (lockTimeoutMs !== undefined) applyLockTimeout(pool, lockTimeoutMs);
  try {
    await job(pool);
  } finally {
    await pool.end();
  }
}

test("accepted lock timeouts give their milliseconds", () => {
  assert.strictEqual(parseLockTimeout("500ms"), 500);
  assert.strictEqual(parseLockTimeout("5s"), 5000);
  assert.strictEqual(parseLockTimeout("1min"), 60_000);
  assert.strictEqual(parseLockTimeout("90s"), 90_000);
  assert.strictEqual(formatLockTimeout(5000), "5s");
  assert.strictEqual(formatLockTimeout(60_000), "1min");
  assert.strictEqual(formatLockTimeout(1500), "1500ms");
});

test("other lock timeouts are rejected", () => {
  for (const input of [
    "0s",
    "5",
    "5 s",
    " 5s",
    "-1s",
    "5h",
    "05s",
    "1.5s",
    "",
    "5s'; DROP TABLE x; --",
    "99999999min",
  ]) {
    assert.throws(
      () => parseLockTimeout(input),
      /Invalid lock timeout/,
      `${JSON.stringify(input)} was accepted`,
    );
  }
});

test("error output does not contain the connection string", () => {
  const uri = "postgresql://someone:secret@db.example.com:5432/postgres";
  const text = redact(`could not connect to ${uri} (${uri})`, uri);
  assert.ok(!text.includes(uri));
  assert.ok(!text.includes("secret"));
  assert.strictEqual(
    text,
    "could not connect to <connection string> (<connection string>)",
  );
});

test("a pool with the option has the lock timeout on its connection", () =>
  withPool(5000, async (pool) => {
    const { rows } = await pool.query<{ ms: number; shown: string }>(
      "SELECT setting::int AS ms, current_setting('lock_timeout') AS shown FROM pg_settings WHERE name = 'lock_timeout'",
    );
    assert.strictEqual(rows[0]?.ms, 5000);
    assert.strictEqual(rows[0]?.shown, "5s");

    const pid = await verifyLockTimeout(pool, 5000);
    assert.ok(pid > 0);
    await verifyLockTimeoutStillActive(pool, 5000, pid);
  }));

test("the verification fails on a pool without the setting", () =>
  withPool(undefined, async (pool) => {
    await assert.rejects(
      verifyLockTimeout(pool, 5000),
      (error: unknown) =>
        error instanceof LockTimeoutNotActiveError &&
        /not active on the migration connection/.test(error.message) &&
        /session mode/.test(error.message),
    );
  }));

test("the check after the migration fails when the session changed", () =>
  withPool(5000, async (pool) => {
    const pid = await verifyLockTimeout(pool, 5000);
    await assert.rejects(
      verifyLockTimeoutStillActive(pool, 5000, pid + 1),
      LockTimeoutNotActiveError,
    );
    await pool.query("SELECT set_config('lock_timeout', '0', false)");
    await assert.rejects(
      verifyLockTimeoutStillActive(pool, 5000, pid),
      LockTimeoutNotActiveError,
    );
  }));

test("the lock timeout ends a wait for a lock", async () => {
  const table = `lock_timeout_test_${randomUUID().replaceAll("-", "")}`;
  const holder = new pg.Client({ connectionString: pgUri });
  await holder.connect();
  try {
    await holder.query(`CREATE TABLE public."${table}" (id int)`);
    try {
      await holder.query("BEGIN");
      await holder.query(
        `LOCK TABLE public."${table}" IN ACCESS EXCLUSIVE MODE`,
      );

      await withPool(200, async (pool) => {
        await verifyLockTimeout(pool, 200);
        const started = Date.now();
        await assert.rejects(
          pool.query(`SELECT count(*) FROM public."${table}"`),
          (error: unknown) =>
            error instanceof pg.DatabaseError && error.code === "55P03",
        );
        // Bounded by the timeout, not by some other limit.
        assert.ok(Date.now() - started < 5000);
      });
    } finally {
      // Outside a transaction this is only a warning.
      await holder.query("ROLLBACK");
      await holder.query(`DROP TABLE IF EXISTS public."${table}"`);
    }
  } finally {
    await holder.end();
  }
});
