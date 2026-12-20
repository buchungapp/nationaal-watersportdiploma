import pg from "pg";
import type * as yargs from "yargs";
import { createDatabase, migrateDatabase } from "../database.ts";
import {
  applyLockTimeout,
  formatLockTimeout,
  parseLockTimeout,
  verifyLockTimeout,
  verifyLockTimeoutStillActive,
} from "../lock-timeout.ts";

export function configureMigrateProgram(argv: yargs.Argv) {
  return argv.command(
    "migrate",
    "Migrates database to the current version",
    (yargs) =>
      yargs
        .option("pg-uri", {
          description: "connection string for postgres",
          type: "string",
          demandOption: true,
        })
        .option("lock-timeout", {
          description:
            "lock_timeout for the migration connection, for example 5s (ms, s or min); set and verified before migrating",
          type: "string",
        })
        .option("dry-run", {
          description:
            "connect, verify the lock timeout and count applied migrations, without migrating",
          type: "boolean",
          default: false,
        }),
    (argv) => main(argv),
  );
}

interface MainConfiguration {
  pgUri: string;
  lockTimeout?: string | undefined;
  dryRun?: boolean | undefined;
}

async function main(configuration: MainConfiguration) {
  const { pgUri } = configuration;
  try {
    await run(configuration);
  } catch (error) {
    console.error(redact(describeError(error), pgUri));
    process.exitCode = 1;
  }
}

async function run(configuration: MainConfiguration) {
  const { pgUri, lockTimeout, dryRun = false } = configuration;

  // Parsed before connecting, so an invalid value never reaches the database.
  const lockTimeoutMs =
    lockTimeout === undefined ? undefined : parseLockTimeout(lockTimeout);

  const db = createDatabase({
    connectionString: pgUri,
    max: 1,
  });
  const pool = db.$client;
  if (lockTimeoutMs !== undefined) applyLockTimeout(pool, lockTimeoutMs);

  try {
    let backendPid: number | undefined;
    if (lockTimeoutMs !== undefined) {
      backendPid = await verifyLockTimeout(pool, lockTimeoutMs);
      console.info(
        `Lock timeout ${formatLockTimeout(lockTimeoutMs)} (${lockTimeoutMs} ms) is active on the migration connection`,
      );
    }

    if (dryRun) {
      const count = await countAppliedMigrations(pool);
      console.info(`Dry run: the database has ${count} migration record(s)`);
      console.info("Dry run: nothing was applied");
      return;
    }

    console.info("Migration start");

    await migrateDatabase(db);

    if (lockTimeoutMs !== undefined && backendPid !== undefined) {
      try {
        await verifyLockTimeoutStillActive(pool, lockTimeoutMs, backendPid);
      } catch (error) {
        throw new Error(
          `The migration did run, but the lock timeout check afterwards failed: ${describeError(error)}`,
        );
      }
    }
  } finally {
    await pool.end();
  }

  console.info("Migration end");
}

async function countAppliedMigrations(pool: pg.Pool) {
  const { rows } = await pool.query<{ exists: boolean }>(
    "SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS exists",
  );
  if (rows[0]?.exists !== true) return 0;
  const result = await pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations",
  );
  return result.rows[0]?.count ?? 0;
}

/**
 * The error's message, with the Postgres fields that help a migration
 * author, and its causes (Drizzle wraps the driver's error in one).
 */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const parts = [error.message.trim()];
  if (error instanceof pg.DatabaseError) {
    if (error.code !== undefined) parts.push(`SQLSTATE ${error.code}`);
    if (error.detail) parts.push(`Detail: ${error.detail}`);
    if (error.hint) parts.push(`Hint: ${error.hint}`);
  }
  if (error.cause !== undefined) {
    parts.push(`Caused by: ${describeError(error.cause)}`);
  }
  return parts.join("\n");
}

/** Removes the connection string from `text`. */
export function redact(text: string, pgUri: string) {
  return pgUri.length > 0
    ? text.replaceAll(pgUri, "<connection string>")
    : text;
}
