import assert from "node:assert";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import pg from "pg";
import { createDatabase, migrateDatabase } from "./database.ts";
import { projectRoot } from "./root.ts";

// Contracting migration M2 (docs/designs/public-api-and-oauth-provider.md):
// public."user".auth_user_id refers to better_auth."user".id.

const pgUri =
  process.env.PGURI ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

/** The check at the top of the M2 migration, read from the migration file. */
function readMigrationCheck() {
  const folder = path.join(projectRoot, "migrations");
  const files = readdirSync(folder).filter(
    (name) =>
      name.endsWith(".sql") &&
      readFileSync(path.join(folder, name), "utf8").includes(
        'ADD CONSTRAINT "user_auth_user_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "better_auth"."user"("id")',
      ),
  );
  assert.strictEqual(files.length, 1);
  const file = readFileSync(path.join(folder, files[0] ?? ""), "utf8");
  const start = file.indexOf("DO $$");
  const endMarker = "$$ LANGUAGE plpgsql;";
  const end = file.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, "the M2 migration has no check block");
  return file.slice(start, end + endMarker.length);
}

const migrationCheck = readMigrationCheck();

async function withRollback(job: (client: pg.Client) => Promise<void>) {
  const database = createDatabase({ connectionString: pgUri, max: 1 });
  try {
    await migrateDatabase(database);
  } finally {
    await database.$client.end();
  }

  const client = new pg.Client({ connectionString: pgUri });
  await client.connect();
  try {
    await client.query("BEGIN");
    await job(client);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
}

async function insertLoginAccount(client: pg.Client, id: string) {
  await client.query(
    `INSERT INTO better_auth."user" (id, email, name) VALUES ($1, $2, 'm2')`,
    [id, `m2.${id}@example.com`],
  );
}

async function insertUser(client: pg.Client, id: string) {
  await client.query(
    `INSERT INTO "user" (auth_user_id, email) VALUES ($1, $2)`,
    [id, `m2.${id}@example.com`],
  );
}

/** Runs `statement` in a savepoint and returns the error it raised. */
async function failure(client: pg.Client, statement: () => Promise<unknown>) {
  await client.query("SAVEPOINT attempt");
  try {
    await statement();
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT attempt");
    return error as pg.DatabaseError;
  }
  assert.fail("the statement succeeded");
}

test("a user row without a login account with the same id is refused", () =>
  withRollback(async (client) => {
    const error = await failure(client, () => insertUser(client, randomUUID()));
    assert.strictEqual(error.code, "23503");
    assert.strictEqual(error.constraint, "user_auth_user_id_fk");
  }));

test("a user row with a login account with the same id is accepted", () =>
  withRollback(async (client) => {
    const id = randomUUID();
    await insertLoginAccount(client, id);
    await insertUser(client, id);
    const { rows } = await client.query(
      `SELECT 1 FROM "user" WHERE auth_user_id = $1`,
      [id],
    );
    assert.strictEqual(rows.length, 1);
  }));

test("a login account that still has a user row cannot be deleted", () =>
  withRollback(async (client) => {
    const id = randomUUID();
    await insertLoginAccount(client, id);
    await insertUser(client, id);
    const error = await failure(client, () =>
      client.query(`DELETE FROM better_auth."user" WHERE id = $1`, [id]),
    );
    assert.strictEqual(error.code, "23503");
    assert.strictEqual(error.constraint, "user_auth_user_id_fk");
  }));

/**
 * The state before M2: the constraint is dropped inside the transaction (and
 * comes back with the rollback). First statement, so the transaction takes
 * the table locks before any other.
 */
async function withoutConstraint(client: pg.Client) {
  await client.query(
    `ALTER TABLE "user" DROP CONSTRAINT "user_auth_user_id_fk"`,
  );
}

test("the migration's check passes when every user row has a login account", () =>
  withRollback(async (client) => {
    await withoutConstraint(client);
    const id = randomUUID();
    await insertLoginAccount(client, id);
    await insertUser(client, id);
    await client.query(migrationCheck);
  }));

test("the migration's check stops and lists the user rows without a login account, by id", () =>
  withRollback(async (client) => {
    await withoutConstraint(client);
    const orphans = [randomUUID(), randomUUID()];
    for (const id of orphans) await insertUser(client, id);

    const error = await failure(client, () => client.query(migrationCheck));
    assert.strictEqual(error.code, "P0001");
    assert.match(error.message, /^2 public\."user" row\(s\) have no /);
    for (const id of orphans) assert.ok(error.message.includes(id));
    assert.ok(!error.message.includes("@"));
    assert.match(error.hint ?? "", /Contracting migration M2/);
  }));

test("the migration's check lists at most 50 ids and says so", () =>
  withRollback(async (client) => {
    await withoutConstraint(client);
    const orphans = Array.from({ length: 51 }, () => randomUUID());
    for (const id of orphans) await insertUser(client, id);

    const error = await failure(client, () => client.query(migrationCheck));
    assert.match(
      error.message,
      /^51 public\."user" row\(s\).*\(the first 50 by id\)/,
    );
    const listed = orphans.filter((id) => error.message.includes(id));
    assert.strictEqual(listed.length, 50);
    // The one left out is the last by id.
    const [left] = orphans.filter((id) => !listed.includes(id));
    assert.strictEqual(left, [...orphans].sort().at(-1));
  }));
