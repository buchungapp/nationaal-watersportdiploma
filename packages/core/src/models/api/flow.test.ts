// The flow test of the OAuth provider (docs/designs/public-api-and-oauth-
// provider.md, C1). It is the guard on every Better Auth upgrade: it drives
// the provider in-process through `auth.handler(new Request(...))` and the
// core functions, against a real database, and asserts on status codes,
// token claims (verified against the published key set) and rows. It removes
// every signing key and the fixed staff test account before it starts, so run
// it only against a disposable database.
//
// It commits: the rollback of a failed approval (assertion 6) cannot be
// observed inside a test transaction. Everything it creates is removed
// afterwards.

import assert from "node:assert";
import { createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { after, before, mock, test } from "node:test";
import {
  AUDIENCE,
  AUTHORIZATION_CODE_LIFETIME_SECONDS,
  CONNECT_PAGE_PATH_MAX_LENGTH,
  CONNECT_REQUEST_LIFETIME_SECONDS,
} from "@nawadi/api-contract";
import * as db from "@nawadi/db";
import { schema as s } from "@nawadi/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { authServerMetadataResponse } from "../../auth/metadata.ts";
import {
  GRANT_CLAIM,
  OAUTH_SCOPES,
  runAsConnectApproval,
  UNSERVED_METADATA_KEYS,
} from "../../auth/oauth-provider.ts";
import {
  AUTH_OTP_EXPIRES_IN_SECONDS,
  getBetterAuth,
  handleAuthRequest,
} from "../../auth/runtime.ts";
import { useQuery, withDatabase } from "../../contexts/index.ts";
import {
  App,
  approveConnectRequest,
  Connection,
  denyConnectRequest,
  readConnectRequest,
} from "./index.ts";
import {
  authorizeQuery,
  basic,
  browser,
  callAuth,
  clientCredentials,
  configureTestProvider,
  connect as connectAs,
  createTestUser,
  exchangeCode as exchangeCodeAs,
  pkce,
  randomIp,
  redirectLocation,
  STAFF_EMAIL,
  sessionHeaders,
  startConnect as startConnectAs,
  TEST_BASE_URL,
  TEST_ISSUER,
  TEST_REDIRECT_URI,
  type TestApp,
  type TestUser,
} from "./testing.ts";

// Test-only values, read when an auth instance is created. The secret is new
// on every run.
configureTestProvider();

const pgUri =
  process.env.PGURI ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const BASE = TEST_BASE_URL;
const ISSUER = TEST_ISSUER;
const REDIRECT_URI = TEST_REDIRECT_URI;
const ALL_SCOPES = [...OAUTH_SCOPES];

const run = `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
const created = {
  emails: [] as string[],
  locationIds: [] as string[],
  clientIds: [] as string[],
};

const fixtures = {} as {
  staff: TestUser;
  outsider: TestUser;
  admin1: TestUser;
  admin2: TestUser;
  locationA: string;
  locationB: string;
  locationC: string;
  app: TestApp;
  narrowApp: TestApp;
};

const state = {} as {
  connectionA: string;
  codeGrantToken: string;
};

// ---------------------------------------------------------------------------
// Helpers (the shared ones are in ./testing.ts)

function withDb<T>(job: () => Promise<T>) {
  return withDatabase(pgUri, job);
}

const call = callAuth;
const location = redirectLocation;

async function createUser(name: string, email: string): Promise<TestUser> {
  const user = await createTestUser(name, email);
  created.emails.push(email);
  return user;
}

async function createLocation(name: string) {
  const [row] = await useQuery()
    .insert(s.location)
    .values({ handle: `c1-flow-${run}-${name}`, name })
    .returning({ id: s.location.id });
  assert.ok(row);
  created.locationIds.push(row.id);
  return row.id;
}

function startConnect(
  user: TestUser,
  app = fixtures.app,
  scope = ALL_SCOPES.join(" "),
) {
  return startConnectAs(user, app, scope);
}

function connect(
  user: TestUser,
  locationId: string,
  scope = ALL_SCOPES.join(" "),
) {
  return connectAs(user, fixtures.app, locationId, scope);
}

function exchangeCode(
  code: string,
  verifier: string,
  overrides: Record<string, string> = {},
) {
  return exchangeCodeAs(fixtures.app, code, verifier, overrides);
}

/** Verifies a JWT against the published key set and returns its parts. */
async function verifyJwt(token: string) {
  const [encodedHeader, encodedPayload, signature] = token.split(".");
  assert.ok(encodedHeader && encodedPayload && signature, "not a JWT");
  const header = JSON.parse(
    Buffer.from(encodedHeader, "base64url").toString(),
  ) as Record<string, unknown>;
  const response = await call("/jwks");
  assert.strictEqual(response.status, 200);
  const { keys } = (await response.json()) as {
    keys: Array<Record<string, unknown>>;
  };
  const jwk = keys.find((key) => key.kid === header.kid);
  assert.ok(jwk, "the signing key is not in the published key set");
  const valid = verify(
    null,
    Buffer.from(`${encodedHeader}.${encodedPayload}`),
    createPublicKey({ key: jwk as never, format: "jwk" }),
    Buffer.from(signature, "base64url"),
  );
  assert.ok(valid, "the signature does not verify");
  const payload = JSON.parse(
    Buffer.from(encodedPayload, "base64url").toString(),
  ) as Record<string, unknown>;
  return { header, payload };
}

async function connectionRows(locationId: string) {
  return useQuery()
    .select()
    .from(s.apiConnection)
    .where(
      and(
        eq(s.apiConnection.appId, fixtures.app.id),
        eq(s.apiConnection.locationId, locationId),
      ),
    );
}

async function expectOAuthError(
  response: Response,
  status: number,
  error: string,
) {
  const body = (await response.json()) as { error?: string };
  // Only the error code and the field names: a body issued by mistake holds
  // a token.
  assert.strictEqual(
    response.status,
    status,
    `expected ${status} ${error}, got ${response.status} ${body.error} (fields: ${Object.keys(body).join(", ")})`,
  );
  assert.strictEqual(body.error, error);
}

/** Runs `job` with the clock (`Date` only) stopped at `now`. */
async function atClock<T>(now: number, job: () => Promise<T>) {
  mock.timers.enable({ apis: ["Date"], now });
  try {
    return await job();
  } finally {
    mock.timers.reset();
  }
}

async function removeUsersByEmail(emails: string[]) {
  if (emails.length === 0) return;
  const query = useQuery();
  await query.delete(s.user).where(inArray(s.user.email, emails));
  await query
    .delete(s.betterAuthUser)
    .where(inArray(s.betterAuthUser.email, emails));
}

// ---------------------------------------------------------------------------
// Fixtures

before(async () => {
  const migration = db.createDatabase({ connectionString: pgUri, max: 1 });
  try {
    await db.migrateDatabase(migration);
  } finally {
    await migration.$client.end();
  }

  await withDb(async () => {
    // Signing keys are stored encrypted with BETTER_AUTH_SECRET, which is new
    // on every run; an earlier run's key cannot be read.
    await useQuery().delete(s.betterAuthJwks);
    // A staff user left behind by an interrupted run would collide.
    await useQuery()
      .delete(s.apiConnection)
      .where(
        inArray(
          s.apiConnection.connectedByUserId,
          useQuery()
            .select({ id: s.user.authUserId })
            .from(s.user)
            .where(eq(s.user.email, STAFF_EMAIL)),
        ),
      );
    await removeUsersByEmail([STAFF_EMAIL]);

    fixtures.staff = await createUser("Staf", STAFF_EMAIL);
    fixtures.outsider = await createUser(
      "Buitenstaander",
      `c1-outsider-${run}@example.com`,
    );
    fixtures.admin1 = await createUser(
      "Admin Een",
      `c1-admin1-${run}@example.com`,
    );
    fixtures.admin2 = await createUser(
      "Admin Twee",
      `c1-admin2-${run}@example.com`,
    );
    fixtures.locationA = await createLocation("a");
    fixtures.locationB = await createLocation("b");
    fixtures.locationC = await createLocation("c");
  });
});

after(async () => {
  await withDb(async () => {
    const query = useQuery();
    await query.execute(
      sql`DROP TRIGGER IF EXISTS c1_flow_test_fail_consent ON better_auth.oauth_consent`,
    );
    await query.execute(
      sql`DROP FUNCTION IF EXISTS public.c1_flow_test_fail_consent()`,
    );
    await query.execute(
      sql`DROP TRIGGER IF EXISTS c1_flow_test_fail_token ON better_auth.oauth_access_token`,
    );
    await query.execute(
      sql`DROP FUNCTION IF EXISTS public.c1_flow_test_fail_token()`,
    );
    await query.execute(
      sql`DROP TRIGGER IF EXISTS c1_flow_test_fail_consent_delete ON better_auth.oauth_consent`,
    );
    await query.execute(
      sql`DROP FUNCTION IF EXISTS public.c1_flow_test_fail_consent_delete()`,
    );
    const appIds = query
      .select({ id: s.apiApp.id })
      .from(s.apiApp)
      .where(inArray(s.apiApp.oauthClientId, created.clientIds));
    if (created.clientIds.length > 0) {
      await query
        .delete(s.apiConnection)
        .where(inArray(s.apiConnection.appId, appIds));
      await query
        .delete(s.apiApp)
        .where(inArray(s.apiApp.oauthClientId, created.clientIds));
      await query
        .delete(s.betterAuthOauthClient)
        .where(inArray(s.betterAuthOauthClient.clientId, created.clientIds));
    }
    if (created.locationIds.length > 0) {
      await query
        .delete(s.apiConnection)
        .where(inArray(s.apiConnection.locationId, created.locationIds));
      await query
        .delete(s.location)
        .where(inArray(s.location.id, created.locationIds));
    }
    await removeUsersByEmail(created.emails);
    await query.delete(s.betterAuthJwks);
  });
});

// ---------------------------------------------------------------------------
// The ten assertions of the spec

test("1. staff create an app, the secret is returned once, everyone else is refused", () =>
  withDb(async () => {
    const created1 = await App.create({
      headers: fixtures.staff.headers,
      name: "Partner Pakket",
      vendorName: "Partner BV",
      contactEmail: "api@partner.example",
      redirectUris: [REDIRECT_URI],
      maxScopes: ALL_SCOPES,
    });
    created.clientIds.push(created1.clientId);
    fixtures.app = {
      id: created1.app.id,
      clientId: created1.clientId,
      secret: created1.clientSecret,
    };
    assert.ok(created1.clientSecret.length >= 32);

    const [client] = await useQuery()
      .select()
      .from(s.betterAuthOauthClient)
      .where(eq(s.betterAuthOauthClient.clientId, created1.clientId));
    assert.ok(client);
    // Stored hashed: the secret itself is nowhere in the database.
    assert.notStrictEqual(client.clientSecret, created1.clientSecret);
    assert.deepStrictEqual(
      {
        disabled: client.disabled,
        skipConsent: client.skipConsent,
        requirePKCE: client.requirePKCE,
        scopes: client.scopes,
        clientCredentialsScopes: client.clientCredentialsScopes,
        grantTypes: client.grantTypes,
        tokenEndpointAuthMethod: client.tokenEndpointAuthMethod,
        redirectUris: client.redirectUris,
        userId: client.userId,
        referenceId: client.referenceId,
      },
      {
        disabled: false,
        skipConsent: false,
        requirePKCE: true,
        scopes: ALL_SCOPES,
        clientCredentialsScopes: ALL_SCOPES,
        grantTypes: ["authorization_code", "client_credentials"],
        tokenEndpointAuthMethod: "client_secret_basic",
        redirectUris: [REDIRECT_URI],
        userId: null,
        referenceId: "nwd",
      },
    );
    const links = await useQuery()
      .select({ resourceId: s.betterAuthOauthClientResource.resourceId })
      .from(s.betterAuthOauthClientResource)
      .where(eq(s.betterAuthOauthClientResource.clientId, created1.clientId));
    assert.deepStrictEqual(links, [{ resourceId: AUDIENCE }]);

    const listed = (await App.list()).find((app) => app.id === created1.app.id);
    assert.ok(listed);
    assert.strictEqual(listed.liveConnections, 0);
    assert.ok(!JSON.stringify(listed).includes(created1.clientSecret));

    // A second app with a narrower ceiling, for assertion 7.
    const created2 = await App.create({
      headers: fixtures.staff.headers,
      name: "Smal Pakket",
      vendorName: "Smal BV",
      contactEmail: "api@smal.example",
      redirectUris: [REDIRECT_URI],
      maxScopes: ["certificates:read"],
    });
    created.clientIds.push(created2.clientId);
    fixtures.narrowApp = {
      id: created2.app.id,
      clientId: created2.clientId,
      secret: created2.clientSecret,
    };

    const countApps = async () =>
      (await useQuery().select({ id: s.apiApp.id }).from(s.apiApp)).length;
    const before = await countApps();
    const attempt = (headers: Headers) =>
      App.create({
        headers,
        name: "Weigeren",
        vendorName: "Weigeren BV",
        contactEmail: "api@weigeren.example",
        redirectUris: [REDIRECT_URI],
        maxScopes: ["certificates:read"],
      });
    await assert.rejects(attempt(fixtures.outsider.headers));
    const impersonating = new Headers(fixtures.staff.headers);
    impersonating.set(
      "cookie",
      `${impersonating.get("cookie")}; impersonated_user_id=${fixtures.outsider.id}`,
    );
    await assert.rejects(attempt(impersonating));
    await assert.rejects(attempt(new Headers()));
    // An address the code could never be delivered to is refused when it is
    // registered, also on an update.
    const refusedByValidator = (error: unknown) =>
      error instanceof Error &&
      error.cause instanceof Error &&
      error.cause.name === "ZodError";
    for (const redirectUri of [
      `${REDIRECT_URI}?error=x`,
      `${REDIRECT_URI}#x`,
    ]) {
      await assert.rejects(
        App.create({
          headers: fixtures.staff.headers,
          name: "Weigeren",
          vendorName: "Weigeren BV",
          contactEmail: "api@weigeren.example",
          redirectUris: [redirectUri],
          maxScopes: ["certificates:read"],
        }),
        refusedByValidator,
        redirectUri,
      );
      await assert.rejects(
        App.update({
          headers: fixtures.staff.headers,
          id: created2.app.id,
          redirectUris: [redirectUri],
        }),
        refusedByValidator,
        redirectUri,
      );
    }
    assert.strictEqual(await countApps(), before);

    // The open registration and self-service endpoints answer 404 to
    // everyone, staff included.
    for (const path of [
      "/oauth2/register",
      "/oauth2/create-client",
      "/oauth2/client/rotate-secret",
      "/oauth2/update-client",
      "/oauth2/delete-client",
      "/oauth2/update-consent",
      "/oauth2/delete-consent",
    ]) {
      for (const headers of [fixtures.staff.headers, new Headers()]) {
        const response = await call(path, {
          headers,
          json: {
            client_id: fixtures.app.clientId,
            redirect_uris: [REDIRECT_URI],
          },
        });
        assert.strictEqual(response.status, 404, `POST ${path}`);
      }
    }
    for (const path of ["/oauth2/get-clients", "/oauth2/get-consents"]) {
      const response = await call(path, { headers: fixtures.staff.headers });
      assert.strictEqual(response.status, 404, `GET ${path}`);
    }
    // The admin endpoints are server-only: not reachable over HTTP.
    const adminCreate = await call("/admin/oauth2/create-client", {
      headers: fixtures.staff.headers,
      json: { redirect_uris: [REDIRECT_URI] },
    });
    assert.strictEqual(adminCreate.status, 404);
    assert.strictEqual(await countApps(), before);
  }));

test("2. authorize with PKCE (S256) leads a logged-in admin to /koppelen; no PKCE, plain or a different redirect address is refused", () =>
  withDb(async () => {
    await startConnect(fixtures.admin1);

    // Without a session the library sends the visitor to the same page,
    // which sends them to /login (C2).
    const { challenge } = pkce();
    const anonymous = await call("/oauth2/authorize", {
      headers: browser(),
      query: authorizeQuery(fixtures.app, challenge),
    });
    assert.strictEqual(anonymous.status, 302);
    assert.strictEqual(location(anonymous).pathname, "/koppelen");

    const refusedToClient = async (
      overrides: Record<string, string | undefined>,
      error: string,
    ) => {
      const response = await call("/oauth2/authorize", {
        headers: browser(fixtures.admin1.headers),
        query: authorizeQuery(fixtures.app, challenge, overrides),
      });
      assert.strictEqual(response.status, 302);
      const target = location(response);
      assert.strictEqual(`${target.origin}${target.pathname}`, REDIRECT_URI);
      assert.strictEqual(target.searchParams.get("error"), error);
      assert.strictEqual(target.searchParams.get("code"), null);
    };
    await refusedToClient(
      { code_challenge: undefined, code_challenge_method: undefined },
      "invalid_request",
    );
    await refusedToClient(
      { code_challenge: pkce().verifier, code_challenge_method: "plain" },
      "invalid_request",
    );
    await refusedToClient({ scope: "openid" }, "invalid_scope");

    // A redirect address that differs by one character is never used: the
    // error goes to our own error page.
    for (const redirect of [
      `${REDIRECT_URI}x`,
      REDIRECT_URI.replace("partner", "partnes"),
    ]) {
      const response = await call("/oauth2/authorize", {
        headers: browser(fixtures.admin1.headers),
        query: authorizeQuery(fixtures.app, challenge, {
          redirect_uri: redirect,
        }),
      });
      assert.strictEqual(response.status, 302);
      const target = location(response);
      assert.strictEqual(target.origin, BASE);
      assert.strictEqual(target.searchParams.get("error"), "invalid_redirect");
    }
  }));

test("3. approving writes one api_connection row and redirects with a code", () =>
  withDb(async () => {
    const { connectionId, code, verifier } = await connect(
      fixtures.admin1,
      fixtures.locationA,
    );
    state.connectionA = connectionId;

    const rows = await connectionRows(fixtures.locationA);
    assert.strictEqual(rows.length, 1);
    assert.partialDeepStrictEqual(rows[0], {
      id: connectionId,
      scopes: ALL_SCOPES,
      connectedByUserId: fixtures.admin1.id,
      connectedByName: "Admin Een",
      revokedAt: null,
    });

    // The consent is stored for this user under the connection id.
    const consents = await useQuery()
      .select()
      .from(s.betterAuthOauthConsent)
      .where(eq(s.betterAuthOauthConsent.referenceId, connectionId));
    assert.strictEqual(consents.length, 1);
    assert.partialDeepStrictEqual(consents[0], {
      userId: fixtures.admin1.id,
      clientId: fixtures.app.clientId,
      scopes: ALL_SCOPES,
    });

    // 4. The token response for that code contains `connection_id`.
    const response = await exchangeCode(code, verifier);
    assert.strictEqual(response.status, 200);
    const body = (await response.json()) as Record<string, unknown>;
    assert.strictEqual(body.connection_id, connectionId);
    assert.strictEqual(body.token_type, "Bearer");
    assert.strictEqual(body.expires_in, 3600);
    assert.strictEqual(body.refresh_token, undefined);
    assert.strictEqual(body.id_token, undefined);
    assert.strictEqual(typeof body.access_token, "string");
    state.codeGrantToken = body.access_token as string;

    // The code is single use.
    await expectOAuthError(
      await exchangeCode(code, verifier),
      400,
      "invalid_grant",
    );
  }));

test("4. the code exchange refuses a wrong code_verifier and a wrong redirect address", () =>
  withDb(async () => {
    const wrongVerifier = await connect(fixtures.admin1, fixtures.locationA);
    await expectOAuthError(
      await exchangeCode(wrongVerifier.code, pkce().verifier),
      400,
      "invalid_grant",
    );

    const wrongRedirect = await connect(fixtures.admin1, fixtures.locationA);
    const response = await exchangeCode(
      wrongRedirect.code,
      wrongRedirect.verifier,
      { redirect_uri: `${REDIRECT_URI}x` },
    );
    assert.strictEqual(response.status, 400);

    const withoutVerifier = await connect(fixtures.admin1, fixtures.locationA);
    const missing = await call("/oauth2/token", {
      headers: basic(fixtures.app),
      form: {
        grant_type: "authorization_code",
        code: withoutVerifier.code,
        redirect_uri: REDIRECT_URI,
      },
    });
    assert.strictEqual(missing.status, 400);
  }));

test("5. approving again reuses the connection; another location gets another one", () =>
  withDb(async () => {
    const consentRows = () =>
      useQuery()
        .select({ id: s.betterAuthOauthConsent.id })
        .from(s.betterAuthOauthConsent)
        .where(
          and(
            eq(s.betterAuthOauthConsent.referenceId, state.connectionA),
            eq(s.betterAuthOauthConsent.userId, fixtures.admin1.id),
          ),
        );
    assert.strictEqual((await consentRows()).length, 1);

    // The library finds the stored consent and answers the continue call
    // with the code at once; the approve action handles that answer.
    const started = await startConnect(fixtures.admin1);
    const session = await getBetterAuth().api.getSession({
      headers: fixtures.admin1.headers,
    });
    assert.ok(session);
    const direct = await runAsConnectApproval(
      {
        userId: fixtures.admin1.id,
        sessionId: session.session.id,
        connectionId: state.connectionA,
      },
      () =>
        getBetterAuth().api.oauth2Continue({
          headers: new Headers(fixtures.admin1.headers),
          body: { postLogin: true, oauth_query: started.oauthQuery },
        }),
    );
    const directUrl = new URL(direct.url, BASE);
    assert.strictEqual(
      `${directUrl.origin}${directUrl.pathname}`,
      REDIRECT_URI,
    );
    assert.ok(directUrl.searchParams.get("code"));

    const again = await connect(fixtures.admin1, fixtures.locationA);
    assert.strictEqual(again.connectionId, state.connectionA);
    assert.strictEqual((await connectionRows(fixtures.locationA)).length, 1);
    assert.strictEqual((await consentRows()).length, 1);

    const other = await connect(fixtures.admin1, fixtures.locationB);
    assert.notStrictEqual(other.connectionId, state.connectionA);
    assert.strictEqual((await connectionRows(fixtures.locationB)).length, 1);
  }));

test("6. when the library's consent write fails, no connection row and no scope change remain", () =>
  withDb(async () => {
    const clientId = fixtures.app.clientId;
    assert.match(clientId, /^[A-Za-z0-9]+$/);
    const query = useQuery();
    await query.execute(sql`
      CREATE FUNCTION public.c1_flow_test_fail_consent() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'consent write refused by the flow test';
      END;
      $$`);
    await query.execute(
      sql.raw(`
      CREATE TRIGGER c1_flow_test_fail_consent
      BEFORE INSERT OR UPDATE ON better_auth.oauth_consent
      FOR EACH ROW WHEN (NEW.client_id = '${clientId}')
      EXECUTE FUNCTION public.c1_flow_test_fail_consent()`),
    );
    try {
      // A new location: the connection row must not survive.
      const forC = await startConnect(fixtures.admin2);
      await assert.rejects(
        approveConnectRequest({
          headers: fixtures.admin2.headers,
          oauthQuery: forC.oauthQuery,
          locationId: fixtures.locationC,
          displayName: fixtures.admin2.name,
        }),
      );
      assert.deepStrictEqual(await connectionRows(fixtures.locationC), []);

      // An existing connection, approved by another admin with fewer
      // scopes: the scope change must not survive.
      const forA = await startConnect(
        fixtures.admin2,
        fixtures.app,
        "certificates:read",
      );
      await assert.rejects(
        approveConnectRequest({
          headers: fixtures.admin2.headers,
          oauthQuery: forA.oauthQuery,
          locationId: fixtures.locationA,
          displayName: fixtures.admin2.name,
        }),
      );
      const [rowA] = await connectionRows(fixtures.locationA);
      assert.deepStrictEqual(rowA?.scopes, ALL_SCOPES);
    } finally {
      await query.execute(
        sql`DROP TRIGGER c1_flow_test_fail_consent ON better_auth.oauth_consent`,
      );
      await query.execute(
        sql`DROP FUNCTION public.c1_flow_test_fail_consent()`,
      );
    }

    // Without the failure, the same approval replaces the scopes and keeps
    // the person who connected first.
    const replaced = await connect(
      fixtures.admin2,
      fixtures.locationA,
      "certificates:read",
    );
    assert.strictEqual(replaced.connectionId, state.connectionA);
    const [rowA] = await connectionRows(fixtures.locationA);
    assert.partialDeepStrictEqual(rowA, {
      scopes: ["certificates:read"],
      connectedByUserId: fixtures.admin1.id,
      connectedByName: "Admin Een",
    });
  }));

test("7. client credentials with resource give a verified JWT for the API; without resource an opaque token", () =>
  withDb(async () => {
    const response = await clientCredentials(fixtures.app);
    assert.strictEqual(response.status, 200);
    const body = (await response.json()) as Record<string, unknown>;
    assert.strictEqual(body.token_type, "Bearer");
    assert.strictEqual(body.expires_in, 3600);
    assert.strictEqual(body.refresh_token, undefined);
    assert.strictEqual(body.connection_id, undefined);

    const { header, payload } = await verifyJwt(body.access_token as string);
    assert.strictEqual(header.alg, "EdDSA");
    assert.strictEqual(header.typ, "at+jwt");
    assert.strictEqual(payload.iss, ISSUER);
    assert.strictEqual(payload.aud, AUDIENCE);
    assert.strictEqual(payload.sub, fixtures.app.clientId);
    assert.strictEqual(payload.client_id, fixtures.app.clientId);
    assert.strictEqual(payload[GRANT_CLAIM], "client_credentials");
    assert.strictEqual(payload.scope, ALL_SCOPES.join(" "));
    assert.strictEqual((payload.exp as number) - (payload.iat as number), 3600);

    // A narrower request gets exactly what it asked for.
    const narrow = await clientCredentials(fixtures.app, {
      resource: AUDIENCE,
      scope: "certificates:read",
    });
    assert.strictEqual(narrow.status, 200);
    const narrowToken = await verifyJwt(
      ((await narrow.json()) as { access_token: string }).access_token,
    );
    assert.strictEqual(narrowToken.payload.scope, "certificates:read");

    // A scope outside the app's ceiling, or one that does not exist.
    await expectOAuthError(
      await clientCredentials(fixtures.narrowApp, {
        resource: AUDIENCE,
        scope: "certificate_holders:read",
      }),
      400,
      "invalid_scope",
    );
    await expectOAuthError(
      await clientCredentials(fixtures.app, {
        resource: AUDIENCE,
        scope: "openid",
      }),
      400,
      "invalid_scope",
    );
    const narrowDefault = await clientCredentials(fixtures.narrowApp);
    assert.strictEqual(narrowDefault.status, 200);
    const narrowDefaultToken = await verifyJwt(
      ((await narrowDefault.json()) as { access_token: string }).access_token,
    );
    assert.strictEqual(narrowDefaultToken.payload.scope, "certificates:read");

    // A resource that is not the API.
    await expectOAuthError(
      await clientCredentials(fixtures.app, {
        resource: "https://elders.example",
      }),
      400,
      "invalid_target",
    );

    // Without a resource the token is opaque: no JWT the API could verify.
    const opaque = await clientCredentials(fixtures.app, {});
    assert.strictEqual(opaque.status, 200);
    const opaqueToken = ((await opaque.json()) as { access_token: string })
      .access_token;
    assert.notStrictEqual(opaqueToken.split(".").length, 3);

    // Without client authentication there is no token, also not for a
    // signed-in user (a cookie without an Origin is refused before that).
    await expectOAuthError(
      await call("/oauth2/token", {
        form: {
          grant_type: "client_credentials",
          client_id: fixtures.app.clientId,
          resource: AUDIENCE,
        },
      }),
      // 400, not 401: no Authorization header was sent (RFC 6749 §5.2).
      400,
      "invalid_client",
    );
    const asUser = await call("/oauth2/token", {
      headers: fixtures.admin1.headers,
      form: { grant_type: "client_credentials", resource: AUDIENCE },
    });
    assert.ok(asUser.status >= 400 && asUser.status < 500);
    assert.ok(!(await asUser.text()).includes("access_token"));
  }));

test("a database error in the HTTP handler is logged by class and code, without the query's values", () =>
  withDb(async () => {
    const clientId = fixtures.app.clientId;
    assert.match(clientId, /^[A-Za-z0-9]+$/);
    const query = useQuery();
    await query.execute(sql`
      CREATE FUNCTION public.c1_flow_test_fail_token() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'token write refused by the flow test';
      END;
      $$`);
    await query.execute(
      sql.raw(`
      CREATE TRIGGER c1_flow_test_fail_token
      BEFORE INSERT ON better_auth.oauth_access_token
      FOR EACH ROW WHEN (NEW.client_id = '${clientId}')
      EXECUTE FUNCTION public.c1_flow_test_fail_token()`),
    );
    const lines: unknown[][] = [];
    const record = (...args: unknown[]) => {
      lines.push(args);
    };
    const spies = [
      mock.method(console, "error", record),
      mock.method(console, "warn", record),
      mock.method(console, "info", record),
      mock.method(console, "log", record),
    ];
    let response: Response;
    try {
      // Without `resource` the token is opaque and stored: the insert fails.
      response = await handleAuthRequest(
        new Request(`${BASE}/api/auth/oauth2/token`, {
          method: "POST",
          headers: {
            ...basic(fixtures.app),
            "content-type": "application/x-www-form-urlencoded",
            "x-forwarded-for": `10.200.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
          },
          body: new URLSearchParams({
            grant_type: "client_credentials",
          }).toString(),
        }),
      );
    } finally {
      for (const spy of spies) spy.mock.restore();
      await query.execute(
        sql`DROP TRIGGER c1_flow_test_fail_token ON better_auth.oauth_access_token`,
      );
      await query.execute(sql`DROP FUNCTION public.c1_flow_test_fail_token()`);
    }

    assert.strictEqual(response.status, 500);
    assert.strictEqual(await response.text(), "");
    const written = JSON.stringify(lines);
    assert.ok(lines.length > 0, "nothing was logged");
    for (const forbidden of [
      "Failed query",
      "params",
      "refused by the flow test",
      clientId,
    ]) {
      assert.ok(!written.includes(forbidden), `${forbidden}: ${written}`);
    }
    assert.ok(written.includes("P0001"), written);
  }));

test("8. a token from the code grant, requested with resource, does not carry the grant claim", () =>
  withDb(async () => {
    const { payload } = await verifyJwt(state.codeGrantToken);
    assert.strictEqual(payload.aud, AUDIENCE);
    assert.strictEqual(payload.sub, fixtures.admin1.id);
    assert.strictEqual(payload.client_id, fixtures.app.clientId);
    assert.notStrictEqual(payload.sub, payload.client_id);
    assert.strictEqual(payload[GRANT_CLAIM], undefined);
  }));

test("the consent rule: only our own approval, for the same user and session, continues past /koppelen", () =>
  withDb(async () => {
    const started = await startConnect(fixtures.admin2);
    const session = await getBetterAuth().api.getSession({
      headers: fixtures.admin2.headers,
    });
    assert.ok(session);
    const continueAs = async (
      entry: { userId: string; sessionId: string } | undefined,
    ) => {
      const job = () =>
        getBetterAuth().api.oauth2Continue({
          headers: new Headers(fixtures.admin2.headers),
          body: { postLogin: true, oauth_query: started.oauthQuery },
        });
      const result = entry
        ? await runAsConnectApproval(
            { ...entry, connectionId: state.connectionA },
            job,
          )
        : await job();
      return new URL(result.url, BASE);
    };

    // Outside the approve action: back to the connect page, no code.
    const outside = await continueAs(undefined);
    assert.strictEqual(outside.pathname, "/koppelen");
    assert.strictEqual(outside.searchParams.get("code"), null);

    // Inside an approval for another session or another user: the same.
    const otherSession = await continueAs({
      userId: session.user.id,
      sessionId: randomUUID(),
    });
    assert.strictEqual(otherSession.pathname, "/koppelen");
    const otherUser = await continueAs({
      userId: fixtures.admin1.id,
      sessionId: session.session.id,
    });
    assert.strictEqual(otherUser.pathname, "/koppelen");

    // A signed query that was tampered with is refused outright. A changed
    // `state` is still a valid request, so only the signature can refuse it.
    const tamperedParams = new URLSearchParams(started.oauthQuery);
    tamperedParams.set("state", `${tamperedParams.get("state")}x`);
    const tampered = tamperedParams.toString();
    await assert.rejects(
      approveConnectRequest({
        headers: fixtures.admin2.headers,
        oauthQuery: tampered,
        locationId: fixtures.locationB,
        displayName: fixtures.admin2.name,
      }),
      (error: unknown) =>
        error instanceof Error &&
        "reason" in error &&
        error.reason === "invalid_request",
    );

    // An impersonating admin cannot approve.
    const impersonating = new Headers(fixtures.admin2.headers);
    impersonating.set(
      "cookie",
      `${impersonating.get("cookie")}; impersonated_user_id=${fixtures.outsider.id}`,
    );
    await assert.rejects(
      approveConnectRequest({
        headers: impersonating,
        oauthQuery: started.oauthQuery,
        locationId: fixtures.locationB,
        displayName: fixtures.admin2.name,
      }),
    );

    // Declining sends the user back to the app with access_denied.
    const denied = await denyConnectRequest({
      headers: fixtures.admin2.headers,
      oauthQuery: started.oauthQuery,
    });
    const deniedUrl = new URL(denied.url);
    assert.strictEqual(
      `${deniedUrl.origin}${deniedUrl.pathname}`,
      REDIRECT_URI,
    );
    assert.strictEqual(deniedUrl.searchParams.get("error"), "access_denied");
  }));

test("a disconnected connection is dead; connecting again gives a new id", () =>
  withDb(async () => {
    const pending = await connect(fixtures.admin1, fixtures.locationB);
    const [rowB] = await connectionRows(fixtures.locationB);
    assert.ok(rowB);

    // Only for its own location.
    await assert.rejects(
      Connection.revoke({
        id: rowB.id,
        locationId: fixtures.locationA,
        userId: fixtures.admin1.id,
      }),
    );
    await Connection.revoke({
      id: rowB.id,
      locationId: fixtures.locationB,
      userId: fixtures.admin2.id,
    });

    const resolved = await Connection.resolve({
      id: rowB.id,
      oauthClientId: fixtures.app.clientId,
    });
    assert.strictEqual(resolved?.live, false);
    assert.ok(resolved?.revokedAt);

    // A code issued before the disconnect can no longer be exchanged.
    const late = await exchangeCode(pending.code, pending.verifier);
    assert.strictEqual(late.status, 400);

    const reconnected = await connect(fixtures.admin1, fixtures.locationB);
    assert.notStrictEqual(reconnected.connectionId, rowB.id);
    const rows = await connectionRows(fixtures.locationB);
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows.filter((row) => row.revokedAt === null).length, 1);
  }));

test("a disconnect is one transaction: if removing the consent fails, the connection stays live", () =>
  withDb(async () => {
    const locationD = await createLocation("d");
    const connected = await connect(fixtures.admin1, locationD);
    const connectionId = connected.connectionId;
    assert.match(connectionId, /^[0-9a-f-]{36}$/);
    const consents = () =>
      useQuery()
        .select({ id: s.betterAuthOauthConsent.id })
        .from(s.betterAuthOauthConsent)
        .where(eq(s.betterAuthOauthConsent.referenceId, connectionId));
    assert.strictEqual((await consents()).length, 1);

    const query = useQuery();
    await query.execute(sql`
      CREATE FUNCTION public.c1_flow_test_fail_consent_delete() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'consent delete refused by the flow test';
      END;
      $$`);
    await query.execute(
      sql.raw(`
      CREATE TRIGGER c1_flow_test_fail_consent_delete
      BEFORE DELETE ON better_auth.oauth_consent
      FOR EACH ROW WHEN (OLD.reference_id = '${connectionId}')
      EXECUTE FUNCTION public.c1_flow_test_fail_consent_delete()`),
    );
    try {
      await assert.rejects(
        Connection.revoke({
          id: connectionId,
          locationId: locationD,
          userId: fixtures.admin1.id,
        }),
      );
    } finally {
      await query.execute(
        sql`DROP TRIGGER c1_flow_test_fail_consent_delete ON better_auth.oauth_consent`,
      );
      await query.execute(
        sql`DROP FUNCTION public.c1_flow_test_fail_consent_delete()`,
      );
    }

    const afterFailure = await Connection.resolve({
      id: connectionId,
      oauthClientId: fixtures.app.clientId,
    });
    assert.strictEqual(afterFailure?.live, true);
    assert.strictEqual((await consents()).length, 1);

    // The retry succeeds, and so does a second one.
    const revoked = await Connection.revoke({
      id: connectionId,
      locationId: locationD,
      userId: fixtures.admin1.id,
    });
    assert.ok(revoked.revokedAt);
    assert.deepStrictEqual(await consents(), []);
    const again = await Connection.revoke({
      id: connectionId,
      locationId: locationD,
      userId: fixtures.admin2.id,
    });
    assert.deepStrictEqual(again.revokedAt, revoked.revokedAt);
  }));

test("the auth handler answers 404 for the provider routes the flow does not use over HTTP", () =>
  withDb(async () => {
    // Each with credentials or a session a real caller would send, so a 404
    // is the closed route and not a refusal for missing input.
    const started = await startConnect(fixtures.admin1);
    const token = (await (await clientCredentials(fixtures.app)).json()) as {
      access_token: string;
    };
    const closed: Array<[string, Parameters<typeof call>[1]]> = [
      [
        "/oauth2/introspect",
        { headers: basic(fixtures.app), form: { token: token.access_token } },
      ],
      [
        "/oauth2/revoke",
        { headers: basic(fixtures.app), form: { token: token.access_token } },
      ],
      [
        "/oauth2/continue",
        {
          headers: fixtures.admin1.headers,
          json: { postLogin: true, oauth_query: started.oauthQuery },
        },
      ],
      [
        "/oauth2/consent",
        {
          headers: fixtures.admin1.headers,
          json: { accept: true, oauth_query: started.oauthQuery },
        },
      ],
      [
        "/oauth2/par",
        {
          headers: basic(fixtures.app),
          form: authorizeQuery(fixtures.app, pkce().challenge),
        },
      ],
      ["/.well-known/oauth-authorization-server", {}],
    ];
    for (const [path, init] of closed) {
      const response = await call(path, init);
      assert.strictEqual(response.status, 404, path);
      // A trailing slash is the same path.
      const slashed = await call(`${path}/`, init);
      assert.strictEqual(slashed.status, 404, `${path}/`);
    }

    // The flow itself, which calls continue and consent in-process, still
    // ends with a token for the connection.
    const location = await createLocation("closed-routes");
    const connected = await connect(fixtures.admin1, location);
    const exchanged = await exchangeCode(connected.code, connected.verifier);
    assert.strictEqual(exchanged.status, 200);
    const body = (await exchanged.json()) as { connection_id?: string };
    assert.strictEqual(body.connection_id, connected.connectionId);
  }));

test("prompt and max_age end in a defined state: login and max_age are refused, none is answered, consent asks again", () =>
  withDb(async () => {
    const authorizeAs = (
      overrides: Record<string, string>,
      signedIn = true,
    ) => {
      const query = authorizeQuery(fixtures.app, pkce().challenge, overrides);
      return call("/oauth2/authorize", {
        headers: browser(signedIn ? fixtures.admin2.headers : undefined),
        query,
      }).then((response) => ({ response, state: query.state }));
    };
    const expectRefused = async (
      overrides: Record<string, string>,
      error: string,
      signedIn = true,
    ) => {
      const { response, state } = await authorizeAs(overrides, signedIn);
      assert.strictEqual(response.status, 302, JSON.stringify(overrides));
      const target = location(response);
      assert.strictEqual(
        `${target.origin}${target.pathname}`,
        REDIRECT_URI,
        JSON.stringify(overrides),
      );
      assert.strictEqual(
        target.searchParams.get("error"),
        error,
        JSON.stringify(overrides),
      );
      assert.strictEqual(target.searchParams.get("state"), state);
      assert.strictEqual(target.searchParams.get("code"), null);
    };

    // A signed-in admin is sent back to the app at once, not to /koppelen.
    await expectRefused({ prompt: "login" }, "login_required");
    await expectRefused({ prompt: "login consent" }, "login_required");
    await expectRefused({ prompt: "create" }, "login_required");
    await expectRefused({ max_age: "3600" }, "login_required");
    await expectRefused({ max_age: "0" }, "login_required");

    // prompt=none: the connect page is always needed, so no code without
    // interaction.
    await expectRefused({ prompt: "none" }, "interaction_required");

    // prompt=consent: the connect page, and approving there gives a code.
    const { response } = await authorizeAs({ prompt: "consent" });
    assert.strictEqual(response.status, 302);
    const next = location(response);
    assert.strictEqual(next.pathname, "/koppelen");
    const approved = await approveConnectRequest({
      headers: fixtures.admin2.headers,
      oauthQuery: next.search.slice(1),
      locationId: fixtures.locationA,
      displayName: fixtures.admin2.name,
    });
    assert.ok(new URL(approved.url).searchParams.get("code"));

    // Without a session: refused at once as well, before the login page.
    await expectRefused({ prompt: "login" }, "login_required", false);
    // prompt=none without a session: the admin would have to log in first.
    await expectRefused({ prompt: "none" }, "login_required", false);
  }));

test("every request that reaches the connect page fits its limit and can be approved; a longer one is refused at once", () =>
  withDb(async () => {
    const { challenge } = pkce();
    const authorize = (stateLength: number, headers?: Headers) =>
      call("/oauth2/authorize", {
        headers: browser(headers),
        query: authorizeQuery(fixtures.app, challenge, {
          state: "s".repeat(stateLength),
        }),
      }).then(location);
    const reachesConnectPage = async (stateLength: number) =>
      (await authorize(stateLength, fixtures.admin2.headers)).pathname ===
      "/koppelen";
    const pathOf = (url: URL) => `${url.pathname}${url.search}`;

    // The longest accepted `state`, signed in: the consent step, whose
    // signed query also carries the session id.
    let accepted = 1;
    let refused = CONNECT_PAGE_PATH_MAX_LENGTH;
    assert.ok(await reachesConnectPage(accepted));
    assert.ok(!(await reachesConnectPage(refused)));
    while (refused - accepted > 1) {
      const middle = Math.floor((accepted + refused) / 2);
      if (await reachesConnectPage(middle)) accepted = middle;
      else refused = middle;
    }

    const longest = await authorize(accepted, fixtures.admin2.headers);
    const path = pathOf(longest);
    assert.ok(path.length <= CONNECT_PAGE_PATH_MAX_LENGTH, `${path.length}`);
    // The bound counts the signature at its longest encoding; it gives away
    // no more than that.
    assert.ok(
      path.length > CONNECT_PAGE_PATH_MAX_LENGTH - 150,
      `${path.length}`,
    );
    const approved = await approveConnectRequest({
      headers: fixtures.admin2.headers,
      oauthQuery: longest.search.slice(1),
      locationId: fixtures.locationA,
      displayName: fixtures.admin2.name,
    });
    assert.ok(new URL(approved.url).searchParams.get("code"));

    // Signed out, the same request goes to the connect page first too.
    const signedOut = await authorize(accepted);
    assert.strictEqual(signedOut.pathname, "/koppelen");
    assert.ok(pathOf(signedOut).length <= CONNECT_PAGE_PATH_MAX_LENGTH);

    // One character more is refused back to the app, before any page.
    const tooLong = await authorize(refused, fixtures.admin2.headers);
    assert.strictEqual(`${tooLong.origin}${tooLong.pathname}`, REDIRECT_URI);
    assert.strictEqual(tooLong.searchParams.get("error"), "invalid_request");
    assert.strictEqual(tooLong.searchParams.get("state"), "s".repeat(refused));
    assert.strictEqual(tooLong.searchParams.get("code"), null);
  }));

test("one address may send 20 token requests and 30 authorize requests a minute", () =>
  withDb(async () => {
    // One new address for this run: the limiter's counts are stored in the
    // database and outlive a run.
    const ip = randomIp();
    const token = () =>
      call("/oauth2/token", {
        ip,
        headers: basic(fixtures.app),
        form: { grant_type: "client_credentials", resource: AUDIENCE },
      });
    for (let request = 1; request <= 20; request++) {
      assert.strictEqual((await token()).status, 200, `token ${request}`);
    }
    const refusedToken = await token();
    assert.strictEqual(refusedToken.status, 429);
    assert.ok(Number(refusedToken.headers.get("x-retry-after")) > 0);

    // Counted per path: the token requests above do not count here.
    const authorize = () =>
      call("/oauth2/authorize", {
        ip,
        headers: browser(fixtures.admin1.headers),
        query: authorizeQuery(fixtures.app, pkce().challenge),
      });
    for (let request = 1; request <= 30; request++) {
      assert.strictEqual(
        (await authorize()).status,
        302,
        `authorize ${request}`,
      );
    }
    assert.strictEqual((await authorize()).status, 429);

    // Another address is not affected.
    assert.strictEqual((await clientCredentials(fixtures.app)).status, 200);
  }));

test("a code and the signed connect request are valid for the contract's lifetimes", () =>
  withDb(async () => {
    // The connect request outlives a login by email code on the way.
    assert.ok(CONNECT_REQUEST_LIFETIME_SECONDS > AUTH_OTP_EXPIRES_IN_SECONDS);

    const started = await startConnect(fixtures.admin1);
    const signed = new URLSearchParams(started.oauthQuery);
    const signedAt = Number(signed.get("ba_iat"));
    assert.strictEqual(
      Number(signed.get("exp")) - Math.floor(signedAt / 1000),
      CONNECT_REQUEST_LIFETIME_SECONDS,
    );
    const requestValidAt = (seconds: number) =>
      atClock(signedAt + seconds * 1000, () =>
        readConnectRequest(started.oauthQuery),
      );
    assert.ok(await requestValidAt(CONNECT_REQUEST_LIFETIME_SECONDS - 5));
    assert.strictEqual(
      await requestValidAt(CONNECT_REQUEST_LIFETIME_SECONDS + 5),
      null,
    );

    // Two codes: each works once.
    const location = await createLocation("lifetimes");
    const before = Date.now();
    const early = await connect(fixtures.admin1, location);
    const late = await connect(fixtures.admin1, location);
    const after = Date.now();
    const exchanged = await atClock(
      before + (AUTHORIZATION_CODE_LIFETIME_SECONDS - 5) * 1000,
      () => exchangeCode(early.code, early.verifier),
    );
    assert.strictEqual(exchanged.status, 200);
    const expired = await atClock(
      after + (AUTHORIZATION_CODE_LIFETIME_SECONDS + 5) * 1000,
      () => exchangeCode(late.code, late.verifier),
    );
    await expectOAuthError(expired, 400, "invalid_grant");
  }));

test("9. deleting the approving user leaves the connection in place", () =>
  withDb(async () => {
    const query = useQuery();
    await query.delete(s.user).where(eq(s.user.authUserId, fixtures.admin1.id));
    await query
      .delete(s.betterAuthUser)
      .where(eq(s.betterAuthUser.id, fixtures.admin1.id));

    const [rowA] = await connectionRows(fixtures.locationA);
    assert.partialDeepStrictEqual(rowA, {
      id: state.connectionA,
      connectedByUserId: null,
      connectedByName: "Admin Een",
      revokedAt: null,
    });
    const resolved = await Connection.resolve({
      id: state.connectionA,
      oauthClientId: fixtures.app.clientId,
    });
    assert.strictEqual(resolved?.live, true);
  }));

test("10. after rotateSecret the old secret is refused; after suspend no token is issued", () =>
  withDb(async () => {
    const oldSecret = fixtures.app.secret;
    const rotated = await App.rotateSecret({
      headers: fixtures.staff.headers,
      id: fixtures.app.id,
    });
    assert.notStrictEqual(rotated.clientSecret, oldSecret);
    fixtures.app.secret = rotated.clientSecret;

    await expectOAuthError(
      await clientCredentials(fixtures.app, { resource: AUDIENCE }, oldSecret),
      401,
      "invalid_client",
    );
    assert.strictEqual((await clientCredentials(fixtures.app)).status, 200);

    // Only staff may rotate or suspend.
    await assert.rejects(
      App.rotateSecret({
        headers: fixtures.admin2.headers,
        id: fixtures.app.id,
      }),
    );
    await assert.rejects(
      App.suspend({ headers: fixtures.admin2.headers, id: fixtures.app.id }),
    );

    const suspended = await App.suspend({
      headers: fixtures.staff.headers,
      id: fixtures.app.id,
    });
    assert.ok(suspended.suspendedAt);
    await expectOAuthError(
      await clientCredentials(fixtures.app),
      401,
      "invalid_client",
    );
    // No new connections either.
    const { challenge } = pkce();
    const authorize = await call("/oauth2/authorize", {
      headers: browser(fixtures.admin2.headers),
      query: authorizeQuery(fixtures.app, challenge),
    });
    assert.strictEqual(authorize.status, 302);
    assert.strictEqual(
      location(authorize).searchParams.get("error"),
      "client_disabled",
    );
    const resolved = await Connection.resolve({
      id: state.connectionA,
      oauthClientId: fixtures.app.clientId,
    });
    assert.strictEqual(resolved?.live, false);

    await App.resume({ headers: fixtures.staff.headers, id: fixtures.app.id });
    assert.strictEqual((await clientCredentials(fixtures.app)).status, 200);
  }));

test("App.update changes only the fields it is given", () =>
  withDb(async () => {
    const client = async () =>
      (
        await useQuery()
          .select({
            name: s.betterAuthOauthClient.name,
            contacts: s.betterAuthOauthClient.contacts,
            redirectUris: s.betterAuthOauthClient.redirectUris,
            scopes: s.betterAuthOauthClient.scopes,
            clientCredentialsScopes:
              s.betterAuthOauthClient.clientCredentialsScopes,
          })
          .from(s.betterAuthOauthClient)
          .where(
            eq(s.betterAuthOauthClient.clientId, fixtures.narrowApp.clientId),
          )
      )[0];
    const before = await client();
    assert.ok(before);

    // Only the ceiling: the name, contacts and redirect addresses stay.
    const updated = await App.update({
      headers: fixtures.staff.headers,
      id: fixtures.narrowApp.id,
      maxScopes: ALL_SCOPES,
    });
    assert.deepEqual(updated.maxScopes, ALL_SCOPES);
    assert.deepEqual(await client(), {
      ...before,
      scopes: ALL_SCOPES,
      clientCredentialsScopes: ALL_SCOPES,
    });

    // Only the name: the ceiling stays.
    await App.update({
      headers: fixtures.staff.headers,
      id: fixtures.narrowApp.id,
      name: "Smal Pakket 2",
    });
    assert.deepEqual(await client(), {
      ...before,
      name: "Smal Pakket 2",
      scopes: ALL_SCOPES,
      clientCredentialsScopes: ALL_SCOPES,
    });
  }));

test("the provider publishes OAuth metadata and no OpenID Connect surface", () =>
  withDb(async () => {
    // RFC 8414 §3.1: at the origin's well-known path with the issuer's path
    // appended, which apps/web routes to this helper.
    const atRoot = await authServerMetadataResponse(
      new Request(`${BASE}/.well-known/oauth-authorization-server/api/auth`),
    );
    assert.strictEqual(atRoot.status, 200);
    assert.strictEqual(atRoot.headers.get("content-type"), "application/json");
    // The whole document, so a key that an upgrade adds fails here and is
    // looked at before partners' OAuth libraries read it. Every entry is
    // something the flow above uses or checks.
    assert.deepStrictEqual(await atRoot.json(), {
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/oauth2/authorize`,
      token_endpoint: `${ISSUER}/oauth2/token`,
      jwks_uri: `${ISSUER}/jwks`,
      scopes_supported: ALL_SCOPES,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "client_credentials"],
      token_endpoint_auth_methods_supported: ["client_secret_basic"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    });

    // Each removed entry is still in the library's own document; one that
    // is gone no longer needs removing.
    const library: object = await getBetterAuth().api.getOAuthServerConfig();
    for (const key of UNSERVED_METADATA_KEYS) {
      assert.ok(key in library, `the library no longer lists ${key}`);
    }

    for (const path of [
      "/.well-known/openid-configuration",
      "/oauth2/userinfo",
      "/token",
    ]) {
      const response = await call(path, { headers: fixtures.staff.headers });
      assert.strictEqual(response.status, 404, path);
    }
  }));

test("in production too, an app may use http://localhost and connect through it; https://localhost is refused by our own rule", async () => {
  // Our rule must not depend on the environment, and the library must agree
  // with it where it differs from plain https. NODE_ENV is read when an auth
  // instance is created (secure cookies), and `withDb` creates a new one, so
  // this test makes its own sessions under production.
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    await withDb(async () => {
      const staff = await sessionHeaders(fixtures.staff.id);
      const admin = await createUser(
        "Admin Lokaal",
        `c1-local-${run}@example.com`,
      );
      // The instance runs with production's settings.
      assert.match(staff.get("cookie") ?? "", /^__Secure-/);
      const LOCAL = "http://localhost:4321/callback";
      const LOOPBACK = "http://127.0.0.1:4321/callback";

      const createdLocal = await App.create({
        headers: staff,
        name: "Lokaal Pakket",
        vendorName: "Lokaal BV",
        contactEmail: "api@lokaal.example",
        redirectUris: [LOCAL, LOOPBACK],
        maxScopes: ALL_SCOPES,
      });
      created.clientIds.push(createdLocal.clientId);
      const app: TestApp = {
        id: createdLocal.app.id,
        clientId: createdLocal.clientId,
        secret: createdLocal.clientSecret,
      };

      // https on localhost is refused by our validation, with its reason,
      // before the library sees it; the library would refuse it too.
      await assert.rejects(
        App.create({
          headers: staff,
          name: "Weigeren",
          vendorName: "Weigeren BV",
          contactEmail: "api@weigeren.example",
          redirectUris: ["https://localhost/callback"],
          maxScopes: ["certificates:read"],
        }),
        (error: unknown) =>
          error instanceof Error &&
          error.cause instanceof Error &&
          error.cause.name === "ZodError" &&
          error.cause.message.includes("must use http, not https"),
      );
      await assert.rejects(
        getBetterAuth().api.adminCreateOAuthClient({
          headers: staff,
          body: {
            redirect_uris: ["https://localhost/callback"],
            application_type: "web",
          },
        }),
        (error: { body?: { error_description?: string } }) =>
          error.body?.error_description?.includes(
            "web clients require https redirect URIs on non-loopback hosts",
          ) === true,
      );

      // The library also accepts the address at the authorize and token
      // steps, for both loopback addresses.
      const locationId = await createLocation("local");
      for (const redirectUri of [LOCAL, LOOPBACK]) {
        const { verifier, challenge } = pkce();
        const query = authorizeQuery(app, challenge, {
          redirect_uri: redirectUri,
        });
        const authorize = await call("/oauth2/authorize", {
          headers: browser(admin.headers),
          query,
        });
        assert.strictEqual(authorize.status, 302, redirectUri);
        const next = location(authorize);
        assert.strictEqual(next.pathname, "/koppelen", redirectUri);
        const approved = await approveConnectRequest({
          headers: admin.headers,
          oauthQuery: next.search.slice(1),
          locationId,
          displayName: admin.name,
        });
        const back = new URL(approved.url);
        assert.strictEqual(`${back.origin}${back.pathname}`, redirectUri);
        assert.strictEqual(back.searchParams.get("state"), query.state);
        const code = back.searchParams.get("code");
        assert.ok(code, redirectUri);
        const token = await exchangeCodeAs(app, code, verifier, {
          redirect_uri: redirectUri,
        });
        assert.strictEqual(token.status, 200, redirectUri);
        const body = (await token.json()) as Record<string, unknown>;
        assert.strictEqual(body.connection_id, approved.connectionId);
      }
    });
  } finally {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
  }
});
