import assert from "node:assert";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import pg from "pg";
import { createDatabase, migrateDatabase } from "./database.ts";
import { projectRoot } from "./root.ts";

const pgUri =
  process.env.PGURI ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

function readSyncStatement() {
  const file = readFileSync(
    path.join(projectRoot, "scripts", "sync-better-auth-users.sql"),
    "utf8",
  );
  const start = file.indexOf("INSERT INTO better_auth");
  assert.ok(start >= 0, "sync script has no INSERT statement");
  return file.slice(start).trim();
}

const syncStatement = readSyncStatement();
const listUnsynced = readFileSync(
  path.join(projectRoot, "scripts", "list-unsynced-auth-users.sql"),
  "utf8",
);

/**
 * A block of SQL from the cutover runbook, read from the spec itself, so that
 * these tests run the statements the operator will run and not a copy that can
 * drift. `firstLine` is the block's first line; placeholders such as `<B>`
 * are left in the text.
 */
function runbookSql(firstLine: string) {
  const lines = readFileSync(
    path.join(
      projectRoot,
      "..",
      "..",
      "docs",
      "designs",
      "public-api-and-oauth-provider.md",
    ),
    "utf8",
  ).split("\n");
  const start = lines.findIndex((line) => line.trim() === firstLine);
  assert.ok(
    start > 0 && lines[start - 1]?.trim() === "```sql",
    `the runbook has no SQL block that starts with: ${firstLine}`,
  );
  const end = lines.findIndex(
    (line, index) => index > start && line.trim() === "```",
  );
  assert.ok(end > start, "the runbook's SQL block is not closed");
  return lines.slice(start, end).join("\n");
}

// Cutover step 5: the deletes for an empty account B, and for a copy X.
const deleteEmptyAccount = runbookSql(
  `DELETE FROM "user" WHERE auth_user_id = '<B>';`,
);
const deleteCopy = runbookSql(
  `DELETE FROM better_auth."user" WHERE id = '<X>';`,
);
// Cutover step 5: every place an account appears other than its user row,
// its sessions and its login accounts.
const referencesTo = runbookSql("SELECT place, n FROM (");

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
    // These tests cover the cutover, which ran before M2: user rows without
    // a login account were possible then. The constraint is dropped inside
    // the transaction and comes back with the rollback; its own tests are in
    // user-auth-user-id-fk.test.ts.
    await client.query(
      `ALTER TABLE "user" DROP CONSTRAINT "user_auth_user_id_fk"`,
    );
    await job(client);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
}

async function seedAuthUser(
  client: pg.Client,
  row: {
    id: string;
    email: string | null;
    confirmed?: boolean;
    deleted?: boolean;
  },
) {
  await client.query(
    `INSERT INTO auth.users (id, email, email_confirmed_at, created_at, updated_at, deleted_at)
     VALUES ($1, $2, CASE WHEN $3 THEN now() END, now() - interval '1 year', now() - interval '1 day',
             CASE WHEN $4 THEN now() END)`,
    [row.id, row.email, row.confirmed ?? true, row.deleted ?? false],
  );
}

async function seedPublicUser(
  client: pg.Client,
  row: { id: string; email: string; displayName?: string },
) {
  await client.query(
    `INSERT INTO "user" (auth_user_id, email, display_name) VALUES ($1, $2, $3)`,
    [row.id, row.email, row.displayName ?? null],
  );
}

async function betterAuthUser(client: pg.Client, id: string) {
  const { rows } = await client.query<{
    id: string;
    email: string;
    name: string;
    email_verified: boolean;
  }>(
    `SELECT id, email, name, email_verified FROM better_auth."user" WHERE id = $1`,
    [id],
  );
  return rows[0];
}

async function countBetterAuthUsers(client: pg.Client) {
  const { rows } = await client.query<{ count: string }>(
    `SELECT count(*) FROM better_auth."user"`,
  );
  return Number(rows[0]?.count);
}

test("the expand migration backfills with the same statement as the script", () =>
  withRollback(async (client) => {
    const migrationsFolder = path.join(projectRoot, "migrations");
    const containing = readdirSync(migrationsFolder).filter(
      (name) =>
        name.endsWith(".sql") &&
        readFileSync(path.join(migrationsFolder, name), "utf8").includes(
          syncStatement,
        ),
    );
    assert.strictEqual(containing.length, 1);

    // Run that migration's file again, as the migrator does, over an account
    // it has not seen: the backfill must copy it. Its other statements can
    // run twice.
    const id = randomUUID();
    await seedAuthUser(client, { id, email: `migratie.${id}@example.com` });
    await client.query(
      readFileSync(path.join(migrationsFolder, containing[0] ?? ""), "utf8"),
    );
    assert.strictEqual(
      (await betterAuthUser(client, id))?.email,
      `migratie.${id}@example.com`,
    );
  }));

test("sync copies Supabase Auth accounts into better_auth.user", () =>
  withRollback(async (client) => {
    const withProfile = randomUUID();
    const unconfirmed = randomUUID();
    const withoutPublicUser = randomUUID();
    const deleted = randomUUID();
    const withoutEmail = randomUUID();

    await seedAuthUser(client, {
      id: withProfile,
      email: `Anna.${withProfile}@Example.com`,
    });
    await seedPublicUser(client, {
      id: withProfile,
      email: `anna.${withProfile}@example.com`,
      displayName: "Anna de Vries",
    });
    await seedAuthUser(client, {
      id: unconfirmed,
      email: `bob.${unconfirmed}@example.com`,
      confirmed: false,
    });
    await seedPublicUser(client, {
      id: unconfirmed,
      email: `bob.${unconfirmed}@example.com`,
    });
    await seedAuthUser(client, {
      id: withoutPublicUser,
      email: `kees.${withoutPublicUser}@example.com`,
    });
    await seedAuthUser(client, {
      id: deleted,
      email: `gone.${deleted}@example.com`,
      deleted: true,
    });
    await seedAuthUser(client, { id: withoutEmail, email: null });

    await client.query(syncStatement);

    assert.deepStrictEqual(await betterAuthUser(client, withProfile), {
      id: withProfile,
      email: `anna.${withProfile}@example.com`,
      name: "Anna de Vries",
      email_verified: true,
    });
    assert.deepStrictEqual(await betterAuthUser(client, unconfirmed), {
      id: unconfirmed,
      email: `bob.${unconfirmed}@example.com`,
      name: `bob.${unconfirmed}`,
      email_verified: false,
    });
    assert.deepStrictEqual(await betterAuthUser(client, withoutPublicUser), {
      id: withoutPublicUser,
      email: `kees.${withoutPublicUser}@example.com`,
      name: `kees.${withoutPublicUser}`,
      email_verified: true,
    });
    assert.strictEqual(await betterAuthUser(client, deleted), undefined);
    assert.strictEqual(await betterAuthUser(client, withoutEmail), undefined);

    // A second run after an address change updates the row and adds nothing.
    const countBefore = await countBetterAuthUsers(client);
    await client.query(`UPDATE auth.users SET email = $2 WHERE id = $1`, [
      withProfile,
      `Anna.New.${withProfile}@Example.com`,
    ]);

    await client.query(syncStatement);

    assert.strictEqual(await countBetterAuthUsers(client), countBefore);
    assert.strictEqual(
      (await betterAuthUser(client, withProfile))?.email,
      `anna.new.${withProfile}@example.com`,
    );
  }));

test("sync skips an account whose address Better Auth holds under another id", () =>
  withRollback(async (client) => {
    const existing = randomUUID();
    const late = randomUUID();
    const email = `late.${late}@example.com`;

    await client.query(
      `INSERT INTO better_auth."user" (id, email, name) VALUES ($1, $2, 'late')`,
      [existing, email],
    );
    await seedAuthUser(client, { id: late, email: email.toUpperCase() });

    await client.query(syncStatement);

    assert.strictEqual(await betterAuthUser(client, late), undefined);
    assert.strictEqual((await betterAuthUser(client, existing))?.email, email);
  }));

test("after the sync, the check lists every account it could not carry over", () =>
  withRollback(async (client) => {
    // Better Auth already holds this address under another id: the account
    // was created on the old login after the address logged in on the new.
    const late = randomUUID();
    const other = randomUUID();
    await client.query(
      `INSERT INTO better_auth."user" (id, email, name) VALUES ($1, $2, 'laat')`,
      [other, `laat.${late}@example.com`],
    );
    await seedAuthUser(client, { id: late, email: `Laat.${late}@example.com` });
    await seedPublicUser(client, {
      id: late,
      email: `laat.${late}@example.com`,
    });
    // Left out by the sync, yet a public."user" row refers to them.
    const deleted = randomUUID();
    await seedAuthUser(client, {
      id: deleted,
      email: `weg.${deleted}@example.com`,
      deleted: true,
    });
    await seedPublicUser(client, {
      id: deleted,
      email: `weg.${deleted}@example.com`,
    });
    const noAddress = randomUUID();
    await seedAuthUser(client, { id: noAddress, email: null });
    await seedPublicUser(client, { id: noAddress, email: "" });
    // Not listed: copied normally, or deleted without anything referring to it.
    const copied = randomUUID();
    await seedAuthUser(client, {
      id: copied,
      email: `goed.${copied}@example.com`,
    });
    const deletedAlone = randomUUID();
    await seedAuthUser(client, {
      id: deletedAlone,
      email: `alleen.${deletedAlone}@example.com`,
      deleted: true,
    });

    await client.query(syncStatement);
    const { rows } = await client.query<{
      auth_user_id: string;
      reason: string;
      better_auth_user_id: string | null;
      has_public_user: boolean;
    }>(listUnsynced);

    const ours = new Set<string>([
      late,
      deleted,
      noAddress,
      copied,
      deletedAlone,
    ]);
    assert.deepStrictEqual(
      rows
        .filter((row) => ours.has(row.auth_user_id))
        .sort((a, b) => a.reason.localeCompare(b.reason)),
      [
        {
          auth_user_id: late,
          reason: "address_taken",
          better_auth_user_id: other,
          has_public_user: true,
        },
        {
          auth_user_id: deleted,
          reason: "deleted",
          better_auth_user_id: null,
          has_public_user: true,
        },
        {
          auth_user_id: noAddress,
          reason: "no_address",
          better_auth_user_id: null,
          has_public_user: true,
        },
      ],
    );
    // Ids only: no column holds an address.
    assert.ok(!JSON.stringify(rows).includes("@"));
  }));

test("the check lists an account that was deleted or lost its address after it was copied", () =>
  withRollback(async (client) => {
    // The expand migration copied both; then the old login deleted one and
    // cleared the other's address.
    const deleted = randomUUID();
    const cleared = randomUUID();
    await seedAuthUser(client, {
      id: deleted,
      email: `gekopieerd.${deleted}@example.com`,
    });
    await seedAuthUser(client, {
      id: cleared,
      email: `gewist.${cleared}@example.com`,
    });
    await client.query(syncStatement);
    await client.query(
      `UPDATE auth.users SET deleted_at = now() WHERE id = $1`,
      [deleted],
    );
    await client.query(`UPDATE auth.users SET email = NULL WHERE id = $1`, [
      cleared,
    ]);

    // The final sync leaves both copies as they are: their addresses still
    // log in.
    await client.query(syncStatement);
    assert.ok(await betterAuthUser(client, deleted));
    assert.ok(await betterAuthUser(client, cleared));

    const { rows } = await client.query<{
      auth_user_id: string;
      reason: string;
      better_auth_user_id: string | null;
      has_public_user: boolean;
    }>(listUnsynced);
    assert.deepStrictEqual(
      rows
        .filter(
          (row) => row.auth_user_id === deleted || row.auth_user_id === cleared,
        )
        .sort((a, b) => a.auth_user_id.localeCompare(b.auth_user_id)),
      [deleted, cleared].sort().map((id) => ({
        auth_user_id: id,
        reason: "removed_after_copy",
        better_auth_user_id: id,
        has_public_user: false,
      })),
    );
    // Ids only: no column holds an address.
    assert.ok(!JSON.stringify(rows).includes("@"));
  }));

/**
 * A session for `id`, as a login on the new build leaves it, and a login
 * account as well, so that the tests cover both cascades.
 */
async function seedLogin(client: pg.Client, id: string) {
  await client.query(
    `INSERT INTO better_auth.session (user_id, token, expires_at)
     VALUES ($1, $2, now() + interval '1 day')`,
    [id, `token-${id}`],
  );
  await client.query(
    `INSERT INTO better_auth.account (user_id, account_id, provider_id)
     VALUES ($1, $2, 'email-otp')`,
    [id, id],
  );
}

async function countLogins(client: pg.Client, id: string) {
  const { rows } = await client.query<{ count: string }>(
    `SELECT (SELECT count(*) FROM better_auth.session WHERE user_id = $1)
          + (SELECT count(*) FROM better_auth.account WHERE user_id = $1) AS count`,
    [id],
  );
  return Number(rows[0]?.count);
}

async function publicUserIds(client: pg.Client, ids: ReadonlyArray<string>) {
  const { rows } = await client.query<{ auth_user_id: string }>(
    `SELECT auth_user_id FROM "user" WHERE auth_user_id = ANY($1)`,
    [ids],
  );
  return rows.map((row) => row.auth_user_id);
}

async function listedFor(client: pg.Client, ids: ReadonlyArray<string>) {
  const { rows } = await client.query<{
    auth_user_id: string;
    reason: string;
  }>(listUnsynced);
  return rows
    .filter((row) => ids.includes(row.auth_user_id))
    .map(({ auth_user_id, reason }) => ({ auth_user_id, reason }));
}

test("an address taken by an empty account goes back to the skipped one once that account is deleted", () =>
  withRollback(async (client) => {
    // A is the Supabase account with the person's data; B logged in on the
    // new build with the same address before the final sync.
    const a = randomUUID();
    const b = randomUUID();
    const email = `terug.${a}@example.com`;
    await seedAuthUser(client, { id: a, email });
    await seedPublicUser(client, { id: a, email, displayName: "Anna" });
    await client.query(
      `INSERT INTO better_auth."user" (id, email, name) VALUES ($1, $2, 'b')`,
      [b, email],
    );
    await seedPublicUser(client, { id: b, email });
    await seedLogin(client, b);
    await client.query(syncStatement);
    assert.deepStrictEqual(await listedFor(client, [a, b]), [
      { auth_user_id: a, reason: "address_taken" },
    ]);

    // Cutover step 5, B is empty.
    await client.query(deleteEmptyAccount.replaceAll("<B>", b));
    const limited = syncStatement.replace(
      "\nON CONFLICT",
      "\n  AND au.id = $1\nON CONFLICT",
    );
    assert.notStrictEqual(limited, syncStatement);
    await client.query(limited, [a]);

    assert.strictEqual(await countLogins(client, b), 0);
    assert.strictEqual(await betterAuthUser(client, b), undefined);
    // B's user row is gone, A's is kept.
    assert.deepStrictEqual(await publicUserIds(client, [a, b]), [a]);
    assert.deepStrictEqual(await betterAuthUser(client, a), {
      id: a,
      email,
      name: "Anna",
      email_verified: true,
    });
    assert.deepStrictEqual(await listedFor(client, [a, b]), []);
  }));

test("deleting a copy whose account was deleted afterwards ends its logins and leaves its user row listed as deleted", () =>
  withRollback(async (client) => {
    const x = randomUUID();
    const email = `kopie.${x}@example.com`;
    await seedAuthUser(client, { id: x, email });
    await seedPublicUser(client, { id: x, email });
    await client.query(syncStatement);
    await seedLogin(client, x);
    await client.query(
      `UPDATE auth.users SET deleted_at = now() WHERE id = $1`,
      [x],
    );
    await client.query(syncStatement);
    assert.deepStrictEqual(await listedFor(client, [x]), [
      { auth_user_id: x, reason: "removed_after_copy" },
    ]);

    // Cutover step 5.
    await client.query(deleteCopy.replaceAll("<X>", x));

    assert.strictEqual(await countLogins(client, x), 0);
    assert.deepStrictEqual(await listedFor(client, [x]), [
      { auth_user_id: x, reason: "deleted" },
    ]);
  }));

test("the cutover's query for an account's references is empty after a login alone and finds a chat", () =>
  withRollback(async (client) => {
    const b = randomUUID();
    const email = `leeg.${b}@example.com`;
    await client.query(
      `INSERT INTO better_auth."user" (id, email, name) VALUES ($1, $2, 'b')`,
      [b, email],
    );
    await seedPublicUser(client, { id: b, email });
    await seedLogin(client, b);
    const references = referencesTo.replaceAll("<B>", b);
    assert.deepStrictEqual((await client.query(references)).rows, []);

    // No foreign key ties a chat to its user: only this query finds it.
    await client.query(`INSERT INTO leercoach.chat (user_id) VALUES ($1)`, [b]);
    assert.deepStrictEqual((await client.query(references)).rows, [
      { place: "leercoach.chat", n: "1" },
    ]);
  }));
