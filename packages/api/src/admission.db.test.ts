// The transport with the real admission ports, against the database (PGURI),
// with real tokens from the OAuth provider driven in-process (C3). Each test
// runs in a transaction that is rolled back, signing keys included.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test, { after } from "node:test";

import {
  AUDIENCE,
  CertificatePage,
  Connection as ConnectionSchema,
  Curriculum,
  ProgramPage,
  SCOPE_CERTIFICATE_HOLDERS_READ,
  SCOPE_CERTIFICATES_READ,
} from "@nawadi/api-contract";
import {
  Api,
  Auth,
  useQuery,
  withDatabase,
  withTestTransaction,
} from "@nawadi/core";
import {
  basic,
  callAuth,
  clientCredentials,
  configureTestProvider,
  connect,
  createTestUser,
  decodeJwt,
  exchangeCode,
  STAFF_EMAIL,
  signWithForeignKey,
  signWithProviderKey,
  TEST_ISSUER,
  TEST_REDIRECT_URI,
  type TestApp,
} from "@nawadi/core/api-testing";
import { createDatabase, schema as s } from "@nawadi/db";
import { eq, inArray, sql } from "drizzle-orm";
import { Schema } from "effect";

import { admissionPorts, providerPorts } from "./admission.ts";
import { coreBridgeLayer } from "./core-bridge.ts";
import { refusingPorts } from "./ports.ts";
import { seedCertificates, testDatabaseUri } from "./test-database.ts";
import {
  BOTH_SCOPES,
  createHarness,
  disposeHarnesses,
  type Harness,
  readError,
} from "./test-harness.ts";

// Before the first auth instance is created.
configureTestProvider();

after(disposeHarnesses);

const CERTIFICATES = "/v1/certificates";
const CONNECTION = "/v1/connection";

interface Provider {
  harness: Harness;
  staff: Headers;
  admin: { id: string; headers: Headers; name: string };
  app: TestApp;
  otherApp: TestApp;
  locationA: string;
  locationB: string;
  certificates: Awaited<ReturnType<typeof seedCertificates>>["certificates"];
  /** The app's live connection at location A, with both scopes. */
  connectionA: string;
  /** The app's live connection at location B, with both scopes. */
  connectionB: string;
  /** The other app's live connection at location A. */
  otherConnection: string;
  /** A client credentials token of the app, with both scopes. */
  token: string;
}

async function createApp(staff: Headers, name: string): Promise<TestApp> {
  const created = await Api.App.create({
    headers: staff,
    name,
    vendorName: `${name} BV`,
    contactEmail: "api@partner.example",
    redirectUris: [TEST_REDIRECT_URI],
    maxScopes: [...BOTH_SCOPES],
  });
  return {
    id: created.app.id,
    clientId: created.clientId,
    secret: created.clientSecret,
  };
}

async function issueToken(app: TestApp, form?: Record<string, string>) {
  const response = await clientCredentials(app, form ?? { resource: AUDIENCE });
  const body = (await response.json()) as { access_token?: string };
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.ok(body.access_token);
  return body.access_token;
}

/** Two apps, two locations with certificates, connections and a token. */
async function setupProvider(): Promise<Provider> {
  const query = useQuery();
  // Keys from earlier runs are encrypted with another secret; inside the
  // transaction they are removed only until the rollback.
  await query.delete(s.betterAuthJwks);
  const staffUsers = query
    .select({ id: s.user.authUserId })
    .from(s.user)
    .where(eq(s.user.email, STAFF_EMAIL));
  await query
    .delete(s.apiConnection)
    .where(inArray(s.apiConnection.connectedByUserId, staffUsers));
  await query.delete(s.user).where(eq(s.user.email, STAFF_EMAIL));
  await query
    .delete(s.betterAuthUser)
    .where(eq(s.betterAuthUser.email, STAFF_EMAIL));

  const staff = (await createTestUser("Staf", STAFF_EMAIL)).headers;
  const admin = await createTestUser(
    "Admin",
    `c3-admin-${crypto.randomUUID()}@example.com`,
  );
  const app = await createApp(staff, "Partner Pakket");
  const otherApp = await createApp(staff, "Ander Pakket");
  const { locationA, locationB, certificates } = await seedCertificates();

  const approve = async (appId: string, locationId: string) =>
    (
      await Api.Connection.approve({
        appId,
        locationId,
        scopes: [...BOTH_SCOPES],
        userId: admin.id,
        displayName: admin.name,
      })
    ).id;

  const harness = await createHarness({
    core: coreBridgeLayer,
    ports: providerPorts,
  });
  return {
    harness,
    staff,
    admin,
    app,
    otherApp,
    locationA,
    locationB,
    certificates,
    connectionA: await approve(app.id, locationA),
    connectionB: await approve(app.id, locationB),
    otherConnection: await approve(otherApp.id, locationA),
    token: await issueToken(app),
  };
}

function withProvider(job: (provider: Provider) => Promise<void>) {
  return () => withTestTransaction(async () => job(await setupProvider()));
}

async function expectError(response: Response, status: number, code: string) {
  assert.equal(response.status, status, await response.clone().text());
  const error = await readError(response);
  assert.equal(error.code, code);
  return error;
}

/** The `token_refusal` of the last log line. */
function lastRefusal(harness: Harness) {
  const entry = harness.logs.at(-1);
  return entry && "token_refusal" in entry ? entry.token_refusal : undefined;
}

async function expectRefusedToken(
  provider: Provider,
  token: string,
  reason: "missing_token" | "invalid_token" | "user_token",
) {
  const response = await provider.harness.request(CERTIFICATES, {
    token,
    connection: provider.connectionA,
  });
  await expectError(response, 401, "unauthorized");
  assert.equal(response.headers.get("WWW-Authenticate"), "Bearer");
  assert.equal(lastRefusal(provider.harness), reason);
}

/** Claims of a token the provider would issue to the app, now. */
function appClaims(provider: Provider) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: TEST_ISSUER,
    aud: AUDIENCE,
    sub: provider.app.clientId,
    client_id: provider.app.clientId,
    scope: BOTH_SCOPES.join(" "),
    [Auth.GRANT_CLAIM]: Auth.GRANT_CLAIM_CLIENT_CREDENTIALS,
    iat: now,
    exp: now + 3600,
  };
}

async function readCertificates(
  harness: Harness,
  token: string,
  connection: string,
) {
  const response = await harness.request(`${CERTIFICATES}?limit=100`, {
    token,
    connection,
  });
  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json();
  Schema.decodeUnknownSync(CertificatePage)(body);
  return body as { items: Array<Record<string, unknown> & CertificateItem> };
}

type CertificateItem = { id: string; location: { id: string } };

/**
 * Holder data and the number are there only with `certificate_holders:read`;
 * without it the holder is `{ id }` alone and the number is absent.
 */
function showsHolder(item: Record<string, unknown>) {
  const holder = item.holder as Record<string, unknown>;
  const keys = Object.keys(holder);
  if ("number" in item && keys.length > 1) return true;
  assert.deepEqual(keys, ["id"]);
  assert.ok(!("number" in item));
  return false;
}

async function readConnection(
  harness: Harness,
  token: string,
  connection: string,
) {
  const response = await harness.request(CONNECTION, { token, connection });
  assert.equal(response.status, 200, await response.clone().text());
  return Schema.decodeUnknownSync(ConnectionSchema)(await response.json());
}

// ---------------------------------------------------------------------------
// The main paths

test(
  "a real token reaches the location's certificates through the whole stack, with and without the holder scope",
  withProvider(async (provider) => {
    const { harness, token } = provider;
    const issuedTo = (locationId: string) =>
      provider.certificates
        .filter((certificate) => certificate.locationId === locationId)
        .map((certificate) => certificate.id);

    const full = await readCertificates(harness, token, provider.connectionA);
    assert.deepEqual(
      full.items.map((item) => item.id),
      issuedTo(provider.locationA),
    );
    for (const item of full.items) {
      assert.equal(item.location.id, provider.locationA);
      assert.ok(showsHolder(item));
    }

    // A token with certificates:read only: the same certificates, no holder.
    const narrow = await issueToken(provider.app, {
      resource: AUDIENCE,
      scope: SCOPE_CERTIFICATES_READ,
    });
    const without = await readCertificates(
      harness,
      narrow,
      provider.connectionA,
    );
    assert.deepEqual(
      without.items.map((item) => item.id),
      issuedTo(provider.locationA),
    );
    for (const item of without.items) {
      assert.ok(!showsHolder(item));
    }

    // The same token for the other connection: only that location's.
    const atB = await readCertificates(harness, token, provider.connectionB);
    assert.deepEqual(
      atB.items.map((item) => item.id),
      issuedTo(provider.locationB),
    );
  }),
);

test(
  "GET /v1/connection describes the connection from the database",
  withProvider(async (provider) => {
    const connection = await readConnection(
      provider.harness,
      provider.token,
      provider.connectionA,
    );
    const [row] = await useQuery()
      .select({ connectedAt: s.apiConnection.connectedAt })
      .from(s.apiConnection)
      .where(eq(s.apiConnection.id, provider.connectionA));
    assert.ok(row);
    assert.deepEqual(connection, {
      id: provider.connectionA,
      location: {
        id: provider.locationA,
        handle: "api-school-a",
        name: "School A",
      },
      scopes: [...BOTH_SCOPES],
      connectedAt: connection.connectedAt,
    });
    assert.match(
      connection.connectedAt,
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/,
    );
    assert.equal(
      new Date(connection.connectedAt).getTime(),
      new Date(row.connectedAt).getTime(),
    );
    assert.equal(provider.harness.logs.at(-1)?.event, "api_request");
    assert.partialDeepStrictEqual(provider.harness.logs.at(-1), {
      status: 200,
      client_id: provider.app.clientId,
      app_id: provider.app.id,
      connection_id: provider.connectionA,
      location_id: provider.locationA,
    });
  }),
);

test(
  "the connection is touched after the response",
  withProvider(async (provider) => {
    const lastUsed = async () =>
      (
        await useQuery()
          .select({ lastUsedAt: s.apiConnection.lastUsedAt })
          .from(s.apiConnection)
          .where(eq(s.apiConnection.id, provider.connectionA))
      )[0]?.lastUsedAt;
    await readConnection(
      provider.harness,
      provider.token,
      provider.connectionA,
    );
    assert.equal(await lastUsed(), null);
    await provider.harness.flushDeferred();
    assert.ok(await lastUsed());
  }),
);

test(
  "a missing or malformed NWD-Connection header answers 400 after a valid token",
  withProvider(async (provider) => {
    for (const connection of [null, "not-a-uuid"]) {
      const response = await provider.harness.request(CERTIFICATES, {
        token: provider.token,
        connection,
      });
      await expectError(response, 400, "validation_failed");
    }
  }),
);

// ---------------------------------------------------------------------------
// Tokens

test(
  "no token, or a header without one, is refused as missing",
  withProvider(async (provider) => {
    const response = await provider.harness.request(CERTIFICATES, {
      token: null,
      connection: provider.connectionA,
    });
    await expectError(response, 401, "unauthorized");
    assert.equal(lastRefusal(provider.harness), "missing_token");
    const empty = await providerPorts.resolvePrincipal(
      new Request("https://api.example/v1/connection", {
        headers: { authorization: "Bearer   " },
      }),
    );
    assert.deepEqual(empty, { status: "refused", reason: "missing_token" });
  }),
);

test(
  "an opaque token (issued without resource) is refused",
  withProvider(async (provider) => {
    const opaque = await issueToken(provider.app, {});
    assert.notEqual(opaque.split(".").length, 3);
    await expectRefusedToken(provider, opaque, "invalid_token");
  }),
);

test(
  "an expired token is refused",
  withProvider(async (provider) => {
    const now = Math.floor(Date.now() / 1000);
    const expired = await signWithProviderKey({
      ...appClaims(provider),
      iat: now - 7200,
      exp: now - 3600,
    });
    await expectRefusedToken(provider, expired, "invalid_token");
  }),
);

test(
  "a token for another audience, or from another issuer, is refused",
  withProvider(async (provider) => {
    for (const claims of [
      { aud: "https://other-api.example" },
      { aud: TEST_ISSUER },
      { iss: "https://other-issuer.example/api/auth" },
    ]) {
      const token = await signWithProviderKey({
        ...appClaims(provider),
        ...claims,
      });
      await expectRefusedToken(provider, token, "invalid_token");
    }
  }),
);

test(
  "a token signed by another key is refused, with our key id or an unknown one",
  withProvider(async (provider) => {
    const { header } = decodeJwt(provider.token);
    assert.equal(header.alg, "EdDSA");
    for (const kid of [header.kid, "unknown-key-id"]) {
      const forged = signWithForeignKey({ kid }, appClaims(provider));
      await expectRefusedToken(provider, forged, "invalid_token");
    }
    // The real token still works afterwards.
    await readConnection(
      provider.harness,
      provider.token,
      provider.connectionA,
    );
  }),
);

test(
  "a token of another type or algorithm is refused",
  withProvider(async (provider) => {
    const { header } = decodeJwt(provider.token);
    const [encodedHeader, encodedPayload] = provider.token.split(".");
    // `alg: none`, our own claims, no signature.
    const unsigned = `${Buffer.from(JSON.stringify({ alg: "none", typ: "at+jwt", kid: header.kid })).toString("base64url")}.${encodedPayload}.`;
    await expectRefusedToken(provider, unsigned, "invalid_token");
    // A changed header breaks the signature.
    const retyped = `${Buffer.from(JSON.stringify({ ...header, typ: "JWT" })).toString("base64url")}.${encodedPayload}.${provider.token.split(".")[2]}`;
    assert.notEqual(retyped.split(".")[0], encodedHeader);
    await expectRefusedToken(provider, retyped, "invalid_token");
  }),
);

test(
  "a token correctly signed with the provider's key but not of type at+jwt is refused",
  withProvider(async (provider) => {
    // The same claims and key as `at+jwt` are accepted.
    const control = await signWithProviderKey(appClaims(provider));
    assert.equal(decodeJwt(control).header.typ, "at+jwt");
    await readConnection(provider.harness, control, provider.connectionA);

    for (const header of [{ typ: "JWT" }, {}]) {
      const token = await signWithProviderKey(appClaims(provider), header);
      const decoded = decodeJwt(token).header;
      assert.equal(decoded.typ, header.typ, JSON.stringify(header));
      assert.equal(decoded.kid, decodeJwt(control).header.kid);
      await expectRefusedToken(provider, token, "invalid_token");
    }
  }),
);

test(
  "a user's token from the code grant is refused with 401, though it is a valid JWT for the API",
  withProvider(async (provider) => {
    const user = await createTestUser(
      "Admin Twee",
      `c3-user-${crypto.randomUUID()}@example.com`,
    );
    const { code, verifier } = await connect(
      user,
      provider.app,
      provider.locationB,
    );
    const response = await exchangeCode(provider.app, code, verifier);
    const body = (await response.json()) as { access_token?: string };
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.ok(body.access_token);
    const { payload } = decodeJwt(body.access_token);
    assert.equal(payload.aud, AUDIENCE);
    assert.equal(payload.sub, user.id);
    assert.equal(payload.client_id, provider.app.clientId);
    assert.equal(payload[Auth.GRANT_CLAIM], undefined);

    await expectRefusedToken(provider, body.access_token, "user_token");
  }),
);

test(
  "the grant claim and sub = client_id are each required",
  withProvider(async (provider) => {
    const { [Auth.GRANT_CLAIM]: _grant, ...withoutClaim } = appClaims(provider);
    for (const claims of [
      withoutClaim,
      { ...appClaims(provider), [Auth.GRANT_CLAIM]: "authorization_code" },
      { ...appClaims(provider), sub: provider.admin.id },
    ]) {
      const token = await signWithProviderKey(claims);
      await expectRefusedToken(provider, token, "user_token");
    }
    // Both present: admitted. The same check passes the provider's tokens.
    const minted = await signWithProviderKey(appClaims(provider));
    await readConnection(provider.harness, minted, provider.connectionA);
  }),
);

test(
  "the signing keys are cached: verifying a token needs no database read",
  withProvider(async (provider) => {
    await readConnection(
      provider.harness,
      provider.token,
      provider.connectionA,
    );
    // Without the keys in the database, the cached set still verifies.
    await useQuery().delete(s.betterAuthJwks);
    await readConnection(
      provider.harness,
      provider.token,
      provider.connectionA,
    );
  }),
);

test(
  "a key read that does not finish answers 503, not 500",
  { timeout: 30_000 },
  async () => {
    const pgUri = await testDatabaseUri();
    // Another connection holds the key table, so reading the keys waits
    // until the library gives up after five seconds.
    const holder = createDatabase({ connectionString: pgUri, max: 1 });
    const lock = await holder.$client.connect();
    try {
      await lock.query("BEGIN");
      await lock.query("LOCK TABLE better_auth.jwks IN ACCESS EXCLUSIVE MODE");
      // Its own database context: a new auth instance with nothing cached.
      const response = await withDatabase(pgUri, async () => {
        try {
          const harness = await createHarness({
            core: coreBridgeLayer,
            ports: providerPorts,
          });
          return await harness.request(CERTIFICATES, {
            token: signWithForeignKey(
              { kid: crypto.randomUUID() },
              { sub: "client", client_id: "client" },
            ),
            connection: crypto.randomUUID(),
          });
        } finally {
          await lock.query("ROLLBACK");
        }
      });
      await expectError(response, 503, "service_unavailable");
    } finally {
      lock.release();
      await holder.$client.end();
    }
  },
);

for (const [failure, options] of [
  // The database cancels the statement after a second.
  ["the database cancels", { statement_timeout: 1_000 }],
  // The library gives up after five seconds; the read keeps running.
  ["does not finish", {}],
] as const)
  test(
    `a key re-read that ${failure} answers 503; a key the cached set has is still checked`,
    { timeout: 30_000 },
    async () => {
      const pgUri = await testDatabaseUri();
      const holder = createDatabase({ connectionString: pgUri, max: 1 });
      const lock = await holder.$client.connect();
      const { rows: before } = await lock.query<{ id: string }>(
        "SELECT id FROM better_auth.jwks",
      );
      const unknownKey = () =>
        signWithForeignKey(
          { kid: crypto.randomUUID() },
          { sub: "client", client_id: "client" },
        );
      try {
        // Its own database context: a new auth instance with nothing cached.
        await withDatabase(
          { connectionString: pgUri, ...options },
          async () => {
            const harness = await createHarness({
              core: coreBridgeLayer,
              ports: providerPorts,
            });
            const request = (token: string) =>
              harness.request(CERTIFICATES, {
                token,
                connection: crypto.randomUUID(),
              });
            // The key set is read and cached; this key id is not in it.
            await expectError(await request(unknownKey()), 401, "unauthorized");
            const { rows: held } = await lock.query<{ id: string }>(
              "SELECT id FROM better_auth.jwks",
            );
            assert.ok(held[0]);

            await lock.query("BEGIN");
            await lock.query(
              "LOCK TABLE better_auth.jwks IN ACCESS EXCLUSIVE MODE",
            );
            try {
              // A key id the cached set lacks makes the library read the keys
              // again; that read fails.
              await expectError(
                await request(unknownKey()),
                503,
                "service_unavailable",
              );
              // A key the cached set has is still checked: a bad signature is
              // refused, outage or not.
              await expectError(
                await request(
                  signWithForeignKey(
                    { kid: held[0].id },
                    { sub: "client", client_id: "client" },
                  ),
                ),
                401,
                "unauthorized",
              );
            } finally {
              await lock.query("ROLLBACK");
            }
          },
        );
      } finally {
        // The first read creates a key when there is none; it is not kept.
        await lock.query(
          "DELETE FROM better_auth.jwks WHERE NOT (id = ANY($1))",
          [before.map((row) => row.id)],
        );
        lock.release();
        await holder.$client.end();
      }
    },
  );

test(
  "a stored key that is malformed is our defect: 500, also on the next request",
  withProvider(async (provider) => {
    // Nothing is cached yet: the first request reads the keys.
    await useQuery().update(s.betterAuthJwks).set({ publicKey: "not a key" });
    for (const token of [
      provider.token,
      signWithForeignKey(
        { kid: crypto.randomUUID() },
        { sub: "client", client_id: "client" },
      ),
    ]) {
      const response = await provider.harness.request(CERTIFICATES, {
        token,
        connection: provider.connectionA,
      });
      await expectError(response, 500, "internal_error");
    }
  }),
);

// ---------------------------------------------------------------------------
// Connections and apps

test(
  "another app's connection id is refused and looks exactly like an unknown one",
  withProvider(async (provider) => {
    const { harness, token } = provider;
    const describe = async (connection: string) => {
      const response = await harness.request(CERTIFICATES, {
        token,
        connection,
        headers: { "x-request-id": "same-request" },
      });
      return {
        status: response.status,
        headers: [...response.headers.entries()],
        body: await response.text(),
      };
    };
    const other = await describe(provider.otherConnection);
    const unknown = await describe(crypto.randomUUID());
    assert.equal(other.status, 403);
    assert.deepEqual(other, unknown);
    assert.equal(JSON.parse(other.body).error.code, "connection_inactive");
  }),
);

test(
  "a revoked connection is refused on the very next request, with the token still valid",
  withProvider(async (provider) => {
    const { harness, token } = provider;
    await readConnection(harness, token, provider.connectionA);
    await Api.Connection.revoke({
      id: provider.connectionA,
      locationId: provider.locationA,
      userId: provider.admin.id,
    });
    await expectError(
      await harness.request(CERTIFICATES, {
        token,
        connection: provider.connectionA,
      }),
      403,
      "connection_inactive",
    );
    // The token itself is still good for the app's other connection.
    await readConnection(harness, token, provider.connectionB);
  }),
);

test(
  "a deleted location ends its connection",
  withProvider(async (provider) => {
    await useQuery()
      .update(s.location)
      .set({ deletedAt: sql`now()` })
      .where(eq(s.location.id, provider.locationA));
    await expectError(
      await provider.harness.request(CERTIFICATES, {
        token: provider.token,
        connection: provider.connectionA,
      }),
      403,
      "connection_inactive",
    );
  }),
);

test(
  "a suspended app is refused with 401 and works again after resume with the same token",
  withProvider(async (provider) => {
    const { harness, token, staff, app } = provider;
    await readConnection(harness, token, provider.connectionA);

    await Api.App.suspend({ headers: staff, id: app.id });
    const refused = await harness.request(CERTIFICATES, {
      token,
      connection: provider.connectionA,
    });
    await expectError(refused, 401, "unauthorized");
    assert.equal(refused.headers.get("WWW-Authenticate"), "Bearer");
    // The token was fine; the app was not.
    assert.equal(lastRefusal(harness), undefined);
    // Whatever the connection: also one that does not exist.
    await expectError(
      await harness.request(CERTIFICATES, {
        token,
        connection: crypto.randomUUID(),
      }),
      401,
      "unauthorized",
    );
    // No new token while suspended.
    assert.equal((await clientCredentials(app)).status >= 400, true);

    await Api.App.resume({ headers: staff, id: app.id });
    await readConnection(harness, token, provider.connectionA);
  }),
);

test(
  "a deleted app is refused with 401",
  withProvider(async (provider) => {
    await useQuery()
      .update(s.apiApp)
      .set({ deletedAt: sql`now()` })
      .where(eq(s.apiApp.id, provider.app.id));
    for (const connection of [provider.connectionA, crypto.randomUUID()])
      await expectError(
        await provider.harness.request(CERTIFICATES, {
          token: provider.token,
          connection,
        }),
        401,
        "unauthorized",
      );
  }),
);

test(
  "a scope removed from the app's ceiling stops working without touching the connection",
  withProvider(async (provider) => {
    const { harness, token, staff, app } = provider;
    const before = await readCertificates(harness, token, provider.connectionA);
    assert.ok(before.items.every(showsHolder));

    await Api.App.update({
      headers: staff,
      id: app.id,
      maxScopes: [SCOPE_CERTIFICATES_READ],
    });

    // The token and the connection still carry both scopes.
    assert.equal(decodeJwt(token).payload.scope, BOTH_SCOPES.join(" "));
    const [row] = await useQuery()
      .select({ scopes: s.apiConnection.scopes })
      .from(s.apiConnection)
      .where(eq(s.apiConnection.id, provider.connectionA));
    assert.deepEqual(row?.scopes, [...BOTH_SCOPES]);

    const after = await readCertificates(harness, token, provider.connectionA);
    assert.ok(after.items.length > 0);
    assert.ok(after.items.every((item) => !showsHolder(item)));
    const connection = await readConnection(
      harness,
      token,
      provider.connectionA,
    );
    assert.deepEqual(connection.scopes, [SCOPE_CERTIFICATES_READ]);
    assert.ok(!connection.scopes.includes(SCOPE_CERTIFICATE_HOLDERS_READ));
  }),
);

test(
  "a connection approved without the holder scope stays without it, whatever the token holds",
  withProvider(async (provider) => {
    await Api.Connection.approve({
      appId: provider.app.id,
      locationId: provider.locationA,
      scopes: [SCOPE_CERTIFICATES_READ],
      userId: provider.admin.id,
      displayName: provider.admin.name,
    });
    const page = await readCertificates(
      provider.harness,
      provider.token,
      provider.connectionA,
    );
    assert.ok(page.items.length > 0);
    assert.ok(page.items.every((item) => !showsHolder(item)));
  }),
);

/**
 * A DPoP proof (RFC 9449 §4.2) for a POST to `url`, with a new ES256 key.
 * cspell:ignore dpop
 */
function dpopProof(url: string) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const { kty, crv, x, y } = publicKey.export({ format: "jwk" });
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${part({ typ: "dpop+jwt", alg: "ES256", jwk: { kty, crv, x, y } })}.${part(
    {
      jti: crypto.randomUUID(),
      htm: "POST",
      htu: url,
      iat: Math.floor(Date.now() / 1000),
    },
  )}`;
  const signature = sign("sha256", Buffer.from(input), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${input}.${signature.toString("base64url")}`;
}

test(
  "a token requested with a DPoP proof is a bearer token the API takes (RFC 9449 §5)",
  withProvider(async (provider) => {
    const response = await callAuth("/oauth2/token", {
      headers: {
        ...basic(provider.app),
        dpop: dpopProof(`${TEST_ISSUER}/oauth2/token`),
      },
      form: { grant_type: "client_credentials", resource: AUDIENCE },
    });
    const body = (await response.json()) as {
      token_type?: string;
      access_token?: string;
    };
    assert.equal(response.status, 200);
    assert.equal(body.token_type, "Bearer");
    assert.ok(body.access_token);
    assert.equal(decodeJwt(body.access_token).payload.cnf, undefined);
    await readConnection(
      provider.harness,
      body.access_token,
      provider.connectionA,
    );
  }),
);

// ---------------------------------------------------------------------------
// The switch

test("the real ports only while the OAuth provider is on", () => {
  assert.equal(admissionPorts({ OAUTH_PROVIDER_ENABLED: "1" }), providerPorts);
  assert.equal(admissionPorts({ OAUTH_PROVIDER_ENABLED: "0" }), refusingPorts);
  assert.equal(admissionPorts({}), refusingPorts);
});

test(
  "holder-only tokens and school grants can read the catalogue until disconnection",
  withProvider(async (provider) => {
    const token = await issueToken(provider.app, {
      resource: AUDIENCE,
      scope: SCOPE_CERTIFICATE_HOLDERS_READ,
    });
    const request = (path: string, connection = provider.connectionA) =>
      provider.harness.request(path, { token, connection });
    await expectError(await request(CERTIFICATES), 403, "forbidden");
    const list = "/v1/programs?course=api-course";
    const programs = Schema.decodeUnknownSync(ProgramPage)(
      await (await request(list)).json(),
    );
    const program = programs.items[0];
    assert.ok(program);
    const detail = `/v1/curricula/${program.curriculumId}`;
    const revision = Schema.decodeUnknownSync(Curriculum)(
      await (await request(detail)).json(),
    );
    assert.equal(revision.program.id, program.id);
    assert.deepEqual(
      await (await request(detail, provider.connectionB)).json(),
      revision,
    );
    // Now restrict the school grant alone and use the original full token.
    const grant = await Api.Connection.approve({
      appId: provider.app.id,
      locationId: provider.locationA,
      scopes: [SCOPE_CERTIFICATE_HOLDERS_READ],
      userId: provider.admin.id,
      displayName: provider.admin.name,
    });
    const withGrant = (path: string) =>
      provider.harness.request(path, {
        token: provider.token,
        connection: grant.id,
      });
    await expectError(await withGrant(CERTIFICATES), 403, "forbidden");
    assert.deepEqual(await (await withGrant(list)).json(), programs);
    assert.deepEqual(await (await withGrant(detail)).json(), revision);
    await Api.Connection.revoke({
      id: grant.id,
      locationId: provider.locationA,
      userId: provider.admin.id,
    });
    for (const path of [list, detail]) {
      await expectError(await withGrant(path), 403, "connection_inactive");
      await expectError(await request(path), 403, "connection_inactive");
      assert.equal((await request(path, provider.connectionB)).status, 200);
    }
  }),
);
