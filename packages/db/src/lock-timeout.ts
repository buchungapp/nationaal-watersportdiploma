import type pg from "pg";

/**
 * The largest value Postgres accepts for lock_timeout: an int, in
 * milliseconds.
 */
const maxLockTimeoutMs = 2_147_483_647;

const units = { ms: 1, s: 1000, min: 60_000 } as const;

/**
 * Parses a lock timeout such as `500ms`, `5s` or `1min` into milliseconds.
 * Only a positive integer directly followed by `ms`, `s` or `min` is
 * accepted, so the value can never carry anything else to the database.
 */
export function parseLockTimeout(input: string): number {
  const match = /^([1-9][0-9]*)(ms|s|min)$/.exec(input);
  if (match === null) {
    throw new Error(
      `Invalid lock timeout ${JSON.stringify(input)}: use a positive whole number followed by ms, s or min, for example 5s.`,
    );
  }
  const amount = Number(match[1]);
  const ms = amount * units[match[2] as keyof typeof units];
  if (ms > maxLockTimeoutMs) {
    throw new Error(
      `Invalid lock timeout ${JSON.stringify(input)}: at most ${maxLockTimeoutMs} ms is allowed.`,
    );
  }
  return ms;
}

/**
 * Sets lock_timeout on every connection the pool opens, with node-postgres'
 * `connect` event. The client runs queries in order, so this statement runs
 * before anything the pool hands the connection out for. A failure here is
 * not raised from the event; `verifyLockTimeout` is what catches it.
 */
export function applyLockTimeout(pool: pg.Pool, ms: number) {
  pool.on("connect", (client) => {
    client
      .query("SELECT set_config('lock_timeout', $1, false)", [`${ms}ms`])
      .catch(() => {
        // Reported by verifyLockTimeout, which reads the setting back.
      });
  });
}

export class LockTimeoutNotActiveError extends Error {
  override name = "LockTimeoutNotActiveError";
}

interface SessionLockTimeout {
  ms: number;
  pid: number;
}

async function readSessionLockTimeout(
  pool: pg.Pool,
): Promise<SessionLockTimeout> {
  const { rows } = await pool.query<SessionLockTimeout>(
    "SELECT setting::int AS ms, pg_backend_pid() AS pid FROM pg_settings WHERE name = 'lock_timeout'",
  );
  const [row] = rows;
  if (row === undefined) {
    throw new LockTimeoutNotActiveError(
      "The lock timeout could not be read on the migration connection.",
    );
  }
  return row;
}

function notActive(expectedMs: number, reason: string) {
  return new LockTimeoutNotActiveError(
    `The lock timeout of ${expectedMs} ms is not active on the migration connection (${reason}). Through a connection pooler, connect in session mode; transaction mode cannot keep a session setting.`,
  );
}

/**
 * Verifies that the pool's connection has lock_timeout set to `expectedMs`.
 * Reads the setting and the backend pid twice: both must match, so a pooler
 * in transaction mode, which may hand each statement to another backend, is
 * caught. Use on a pool with `max: 1`. Returns the backend pid.
 */
export async function verifyLockTimeout(
  pool: pg.Pool,
  expectedMs: number,
): Promise<number> {
  const first = await readSessionLockTimeout(pool);
  const second = await readSessionLockTimeout(pool);
  if (first.pid !== second.pid) {
    throw notActive(
      expectedMs,
      `two reads ran on different database sessions, ${first.pid} and ${second.pid}`,
    );
  }
  for (const read of [first, second]) {
    if (read.ms !== expectedMs) {
      throw notActive(expectedMs, `the connection has ${read.ms} ms`);
    }
  }
  return first.pid;
}

/**
 * Checks that lock_timeout is still `expectedMs` on the same backend as
 * before (`expectedPid`).
 */
export async function verifyLockTimeoutStillActive(
  pool: pg.Pool,
  expectedMs: number,
  expectedPid: number,
) {
  const read = await readSessionLockTimeout(pool);
  if (read.pid !== expectedPid) {
    throw notActive(
      expectedMs,
      `the session changed from ${expectedPid} to ${read.pid}`,
    );
  }
  if (read.ms !== expectedMs) {
    throw notActive(expectedMs, `the connection has ${read.ms} ms`);
  }
}

/** Formats milliseconds the way the option takes them: 5000 → `5s`. */
export function formatLockTimeout(ms: number) {
  if (ms % units.min === 0) return `${ms / units.min}min`;
  if (ms % units.s === 0) return `${ms / units.s}s`;
  return `${ms}ms`;
}
