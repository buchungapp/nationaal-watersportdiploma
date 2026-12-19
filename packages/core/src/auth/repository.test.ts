import assert from "node:assert";
import { randomUUID } from "node:crypto";
import test from "node:test";
import * as db from "@nawadi/db";
import { schema as s } from "@nawadi/db";
import { eq, inArray, or } from "drizzle-orm";
import {
  useQuery,
  withDatabase,
  withTestTransaction,
  withTransaction,
} from "../contexts/index.ts";
import {
  findUserByEmail,
  getOrCreateUser,
  updateUserEmail,
} from "./repository.ts";

const pgUri =
  process.env.PGURI ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

function uniqueEmail(name: string) {
  return `${name}.${randomUUID()}@example.com`;
}

async function rowsFor(email: string) {
  const query = useQuery();
  const betterAuth = await query
    .select({ id: s.betterAuthUser.id, email: s.betterAuthUser.email })
    .from(s.betterAuthUser)
    .where(eq(s.betterAuthUser.email, email));
  const ids = betterAuth.map((row) => row.id);
  // By address as well as by id, so a public."user" row without a Better
  // Auth row (an orphan) shows up too.
  const publicUser = await query
    .select({ id: s.user.authUserId, email: s.user.email })
    .from(s.user)
    .where(
      ids.length > 0
        ? or(eq(s.user.email, email), inArray(s.user.authUserId, ids))
        : eq(s.user.email, email),
    );
  return { betterAuth, publicUser };
}

/**
 * Runs the job on a real connection pool, outside a test transaction, so
 * that concurrent calls and real commits and rollbacks can be observed. The
 * rows for the given addresses are removed afterwards.
 */
async function withCommittingDatabase(
  emails: string[],
  job: () => Promise<void>,
) {
  const migration = db.createDatabase({ connectionString: pgUri, max: 1 });
  try {
    await db.migrateDatabase(migration);
  } finally {
    await migration.$client.end();
  }

  await withDatabase(pgUri, async () => {
    try {
      await job();
    } finally {
      const query = useQuery();
      await query.delete(s.user).where(inArray(s.user.email, emails));
      await query
        .delete(s.betterAuthUser)
        .where(inArray(s.betterAuthUser.email, emails));
    }
  });
}

test("getOrCreateUser returns one id for the same address in any case", () =>
  withTestTransaction(async () => {
    const email = uniqueEmail("anna");

    const first = await getOrCreateUser({
      email: email.toUpperCase(),
      displayName: "Anna",
    });
    const second = await getOrCreateUser({ email: `  ${email}  ` });

    assert.strictEqual(second.id, first.id);
    assert.deepStrictEqual(await rowsFor(email), {
      betterAuth: [{ id: first.id, email }],
      publicUser: [{ id: first.id, email }],
    });
    assert.deepStrictEqual(await findUserByEmail(email.toUpperCase()), {
      id: first.id,
      email,
      name: "Anna",
    });
  }));

test("getOrCreateUser adds a missing public.user row for an existing login", () =>
  withTestTransaction(async () => {
    const email = uniqueEmail("kees");
    const id = randomUUID();
    await useQuery()
      .insert(s.betterAuthUser)
      .values({ id, email, name: "kees" });

    assert.deepStrictEqual(await getOrCreateUser({ email }), { id });
    assert.deepStrictEqual((await rowsFor(email)).publicUser, [{ id, email }]);
  }));

test("two concurrent getOrCreateUser calls create one user", async () => {
  const email = uniqueEmail("concurrent");

  await withCommittingDatabase([email], async () => {
    const [a, b] = await Promise.all([
      getOrCreateUser({ email }),
      getOrCreateUser({ email: email.toUpperCase() }),
    ]);

    assert.strictEqual(a.id, b.id);
    assert.deepStrictEqual(await rowsFor(email), {
      betterAuth: [{ id: a.id, email }],
      publicUser: [{ id: a.id, email }],
    });
  });
});

test("getOrCreateUser inside a transaction that rolls back leaves neither row", async () => {
  const email = uniqueEmail("rollback");

  await withCommittingDatabase([email], async () => {
    const rollback = new Error("rollback");

    await assert.rejects(
      withTransaction(async () => {
        await getOrCreateUser({ email });
        assert.strictEqual((await rowsFor(email)).publicUser.length, 1);
        throw rollback;
      }),
      rollback,
    );

    assert.deepStrictEqual(await rowsFor(email), {
      betterAuth: [],
      publicUser: [],
    });
  });
});

test("updateUserEmail changes the address in both tables", () =>
  withTestTransaction(async () => {
    const email = uniqueEmail("old");
    const newEmail = uniqueEmail("new");
    const { id } = await getOrCreateUser({ email });

    await updateUserEmail({ userId: id, email: newEmail.toUpperCase() });

    assert.deepStrictEqual(await rowsFor(newEmail), {
      betterAuth: [{ id, email: newEmail }],
      publicUser: [{ id, email: newEmail }],
    });
    assert.strictEqual(await findUserByEmail(email), undefined);
  }));

test("updateUserEmail fails for an unknown account", () =>
  withTestTransaction(async () => {
    await assert.rejects(
      updateUserEmail({
        userId: randomUUID(),
        email: uniqueEmail("nobody"),
      }),
      /No account with id/,
    );
  }));
