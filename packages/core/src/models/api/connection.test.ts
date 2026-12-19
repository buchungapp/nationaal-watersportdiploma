import assert from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { schema as s } from "@nawadi/db";
import { eq, sql } from "drizzle-orm";
import { useQuery, withTestTransaction } from "../../contexts/index.ts";
import * as Connection from "./connection.ts";

// The connection rules without the OAuth library: rows are inserted directly.
// The whole flow through the library is in flow.test.ts.

async function setup() {
  const query = useQuery();
  const userId = randomUUID();
  await query.insert(s.betterAuthUser).values({
    id: userId,
    email: `c1-connection-${userId}@example.com`,
    name: "C1 connection",
  });
  await query.insert(s.user).values({
    authUserId: userId,
    email: `c1-connection-${userId}@example.com`,
  });
  const [location] = await query
    .insert(s.location)
    .values({ handle: `c1-connection-${userId}` })
    .returning({ id: s.location.id });
  assert.ok(location);

  const createApp = async (maxScopes: string[]) => {
    const clientId = randomBytes(16).toString("hex");
    await query
      .insert(s.betterAuthOauthClient)
      .values({ clientId, redirectUris: ["https://partner.example/callback"] });
    const [app] = await query
      .insert(s.apiApp)
      .values({
        name: "Partner",
        ownerType: "vendor",
        vendorName: "Partner BV",
        contactEmail: "api@partner.example",
        oauthClientId: clientId,
        maxScopes,
      })
      .returning({ id: s.apiApp.id });
    assert.ok(app);
    return { id: app.id, clientId };
  };

  return { userId, locationId: location.id, createApp };
}

test("approve creates, then reuses, the live connection; revoke ends it", () =>
  withTestTransaction(async () => {
    const { userId, locationId, createApp } = await setup();
    const app = await createApp([
      "certificates:read",
      "certificate_holders:read",
    ]);

    const first = await Connection.approve({
      appId: app.id,
      locationId,
      scopes: ["certificate_holders:read", "certificates:read"],
      userId,
      displayName: "Eerste",
    });
    // Stored in a fixed order, whatever order they were asked in.
    assert.deepStrictEqual(first.scopes, [
      "certificates:read",
      "certificate_holders:read",
    ]);

    const second = await Connection.approve({
      appId: app.id,
      locationId,
      scopes: ["certificates:read"],
      userId: randomUUID(),
      displayName: "Tweede",
    });
    assert.strictEqual(second.id, first.id);
    assert.deepStrictEqual(second.scopes, ["certificates:read"]);
    assert.strictEqual(second.connectedByName, "Eerste");
    assert.strictEqual(second.connectedByUserId, userId);

    const listed = await Connection.listForLocation(locationId);
    assert.deepStrictEqual(
      listed.map((row) => [row.id, row.app.name]),
      [[first.id, "Partner"]],
    );

    await assert.rejects(
      Connection.revoke({ id: first.id, locationId: randomUUID(), userId }),
    );
    const revoked = await Connection.revoke({
      id: first.id,
      locationId,
      userId,
    });
    assert.ok(revoked.revokedAt);
    assert.deepStrictEqual(await Connection.listForLocation(locationId), []);
    // A retry changes nothing and succeeds.
    const retried = await Connection.revoke({
      id: first.id,
      locationId,
      userId: randomUUID(),
    });
    assert.strictEqual(retried.id, first.id);
    assert.deepStrictEqual(retried.revokedAt, revoked.revokedAt);

    const third = await Connection.approve({
      appId: app.id,
      locationId,
      scopes: ["certificates:read"],
      userId,
      displayName: "Eerste",
    });
    assert.notStrictEqual(third.id, first.id);
  }));

test("approve refuses a suspended app, a deleted app and scopes above the ceiling", () =>
  withTestTransaction(async () => {
    const { userId, locationId, createApp } = await setup();
    const app = await createApp(["certificates:read"]);
    const approve = (
      scopes: Array<"certificates:read" | "certificate_holders:read">,
    ) =>
      Connection.approve({
        appId: app.id,
        locationId,
        scopes,
        userId,
        displayName: "Admin",
      });

    await assert.rejects(approve(["certificate_holders:read"]));
    await assert.rejects(
      // @ts-expect-error: not a scope
      approve(["certificates:write"]),
    );

    await useQuery()
      .update(s.apiApp)
      .set({ suspendedAt: sql`now()` })
      .where(eq(s.apiApp.id, app.id));
    await assert.rejects(approve(["certificates:read"]));

    await useQuery()
      .update(s.apiApp)
      .set({ suspendedAt: null, deletedAt: sql`now()` })
      .where(eq(s.apiApp.id, app.id));
    await assert.rejects(approve(["certificates:read"]));
  }));

test("resolve answers only for the app's own connections and reports why one is not live", () =>
  withTestTransaction(async () => {
    const { userId, locationId, createApp } = await setup();
    const app = await createApp(["certificates:read"]);
    const other = await createApp(["certificates:read"]);
    const connection = await Connection.approve({
      appId: app.id,
      locationId,
      scopes: ["certificates:read"],
      userId,
      displayName: "Admin",
    });

    const live = await Connection.resolve({
      id: connection.id,
      oauthClientId: app.clientId,
    });
    assert.partialDeepStrictEqual(live, {
      id: connection.id,
      locationId,
      scopes: ["certificates:read"],
      app: { id: app.id, maxScopes: ["certificates:read"] },
      locationExists: true,
      live: true,
    });

    // Another app's client, an unknown id and a malformed header value.
    assert.strictEqual(
      await Connection.resolve({
        id: connection.id,
        oauthClientId: other.clientId,
      }),
      null,
    );
    assert.strictEqual(
      await Connection.resolve({
        id: randomUUID(),
        oauthClientId: app.clientId,
      }),
      null,
    );
    assert.strictEqual(
      await Connection.resolve({ id: "'; drop", oauthClientId: app.clientId }),
      null,
    );

    await useQuery()
      .update(s.location)
      .set({ deletedAt: sql`now()` })
      .where(eq(s.location.id, locationId));
    const gone = await Connection.resolve({
      id: connection.id,
      oauthClientId: app.clientId,
    });
    assert.strictEqual(gone?.locationExists, false);
    assert.strictEqual(gone?.live, false);
  }));

test("touch writes last_used_at at most once a minute", () =>
  withTestTransaction(async () => {
    const { userId, locationId, createApp } = await setup();
    const app = await createApp(["certificates:read"]);
    const connection = await Connection.approve({
      appId: app.id,
      locationId,
      scopes: ["certificates:read"],
      userId,
      displayName: "Admin",
    });
    const lastUsed = async () =>
      (
        await useQuery()
          .select({ lastUsedAt: s.apiConnection.lastUsedAt })
          .from(s.apiConnection)
          .where(eq(s.apiConnection.id, connection.id))
      )[0]?.lastUsedAt;

    assert.strictEqual(await lastUsed(), null);
    await Connection.touch(connection.id);
    const first = await lastUsed();
    assert.ok(first);

    // Within the minute: unchanged.
    await useQuery()
      .update(s.apiConnection)
      .set({ lastUsedAt: sql`now() - interval '30 seconds'` })
      .where(eq(s.apiConnection.id, connection.id));
    const halfMinute = await lastUsed();
    await Connection.touch(connection.id);
    assert.strictEqual(await lastUsed(), halfMinute);

    // After it: written again.
    await useQuery()
      .update(s.apiConnection)
      .set({ lastUsedAt: sql`now() - interval '2 minutes'` })
      .where(eq(s.apiConnection.id, connection.id));
    const old = await lastUsed();
    await Connection.touch(connection.id);
    assert.notStrictEqual(await lastUsed(), old);
  }));
