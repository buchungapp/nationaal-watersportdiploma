import assert from "node:assert";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { schema as s } from "@nawadi/db";
import { eq } from "drizzle-orm";
import { useQuery, withTestTransaction } from "../../contexts/index.ts";
import { fromId, getOrCreateFromEmail } from "./user.ts";

function uniqueEmail(name: string) {
  return `${name}.${randomUUID()}@example.com`;
}

async function loginAccount(id: string) {
  return useQuery()
    .select({ id: s.betterAuthUser.id, email: s.betterAuthUser.email })
    .from(s.betterAuthUser)
    .where(eq(s.betterAuthUser.id, id));
}

test("getOrCreateFromEmail creates the login account and the user with one id", () =>
  withTestTransaction(async () => {
    const email = uniqueEmail("Marit");

    const { id } = await getOrCreateFromEmail({
      email: ` ${email.toUpperCase()} `,
      displayName: "Marit",
    });

    assert.deepStrictEqual(await loginAccount(id), [
      { id, email: email.toLowerCase() },
    ]);

    const user = await fromId(id);
    assert.strictEqual(user.authUserId, id);
    assert.strictEqual(user.email, email.toLowerCase());
    assert.strictEqual(user.displayName, "Marit");
  }));

test("getOrCreateFromEmail returns the existing account for a known address", () =>
  withTestTransaction(async () => {
    const email = uniqueEmail("joost");

    const first = await getOrCreateFromEmail({ email });
    const second = await getOrCreateFromEmail({ email: email.toUpperCase() });

    assert.strictEqual(second.id, first.id);
  }));

test("fromId adds the missing user row for a login account", () =>
  withTestTransaction(async () => {
    const email = uniqueEmail("lies");
    const id = randomUUID();
    await useQuery()
      .insert(s.betterAuthUser)
      .values({ id, email, name: "lies" });

    const user = await fromId(id);

    assert.strictEqual(user.authUserId, id);
    assert.strictEqual(user.email, email);

    // A second read finds the row instead of inserting again.
    assert.deepStrictEqual(await fromId(id), user);
  }));

test("fromId fails for an id without a login account", () =>
  withTestTransaction(async () => {
    await assert.rejects(fromId(randomUUID()));
  }));
