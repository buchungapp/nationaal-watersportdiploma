// A partner app in miniature, for testing the connect flow of the public API
// by hand against a local server (docs/designs/public-api-and-oauth-
// provider.md, C2 acceptance). Never run it against production: it reads
// the client secret from the environment and prints tokens.
//
//   connect   Builds the authorize URL with PKCE (S256), prints it, waits
//             for the browser to come back on the redirect address and
//             exchanges the code. Prints the token response, including
//             `connection_id`, or the error the app received.
//   token     Gets a client credentials token for the API, verifies it
//             against the published key set and asks core whether the
//             connection in CONNECTION_ID is live (Connection.resolve).
//   fixtures  Local test data: a second location, an admin of two
//             locations and an admin of one. Only on a disposable local
//             database, confirmed with OAUTH_TEST_FIXTURES=1.
//
// Environment: NWD_BASE_URL (the local site, e.g. http://localhost:3471),
// CLIENT_ID and CLIENT_SECRET (from /secretariaat/api-apps), REDIRECT_URI
// (registered on the app, e.g. http://localhost:3472/callback), SCOPE
// (default: both scopes), CONNECTION_ID (token), PGURI (token, fixtures),
// OAUTH_TEST_FIXTURES (fixtures).
//
//   pnpm --filter @nawadi/scripts exec tsx src/oauth-test-client.ts connect

import assert from "node:assert";
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { createServer } from "node:http";
import { AUDIENCE } from "@nawadi/api-contract";
import {
  Api,
  Location,
  User,
  useQuery,
  withDatabase,
  withTransaction,
} from "@nawadi/core";
import { schema as s } from "@nawadi/db";
import { eq } from "drizzle-orm";
import {
  assertDisposableDatabase,
  callbackMessage,
  callbackPage,
  readCallback,
} from "./utils/oauth-test-client.ts";

function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function assertLocal(url: string) {
  const { hostname } = new URL(url);
  assert.ok(
    hostname === "localhost" || hostname === "127.0.0.1",
    `refusing to run against ${hostname}: local servers only`,
  );
}

function basicAuth() {
  const credentials = `${env("CLIENT_ID")}:${env("CLIENT_SECRET")}`;
  return `Basic ${Buffer.from(credentials).toString("base64")}`;
}

async function tokenRequest(form: Record<string, string>) {
  const response = await fetch(`${env("NWD_BASE_URL")}/api/auth/oauth2/token`, {
    method: "POST",
    headers: {
      authorization: basicAuth(),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form),
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function connect() {
  const base = env("NWD_BASE_URL");
  assertLocal(base);
  const redirectUri = env("REDIRECT_URI");
  const callback = new URL(redirectUri);
  assertLocal(redirectUri);

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(8).toString("hex");

  const authorize = new URL("/api/auth/oauth2/authorize", base);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: env("CLIENT_ID"),
    redirect_uri: redirectUri,
    scope: process.env.SCOPE ?? "certificates:read certificate_holders:read",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: AUDIENCE,
  }).toString();

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", redirectUri);
    if (url.pathname !== callback.pathname) {
      response.writeHead(404).end();
      return;
    }
    const outcome = readCallback(url.searchParams, state);
    const result: Record<string, unknown> = {
      callback: Object.fromEntries(url.searchParams),
      outcome: outcome.kind,
    };
    let tokenStatus: number | undefined;
    if (outcome.kind === "code") {
      const tokenResponse = await tokenRequest({
        grant_type: "authorization_code",
        code: outcome.code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        resource: AUDIENCE,
      });
      tokenStatus = tokenResponse.status;
      result.tokenResponse = tokenResponse;
    }
    console.log(`RESULT ${JSON.stringify(result)}`);
    response
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(callbackPage(callbackMessage(outcome, tokenStatus)));
    server.close();
  });

  // The browser may resolve localhost to either address.
  server.listen(Number(callback.port), "127.0.0.1");
  console.log(`AUTHORIZE ${authorize.href}`);
}

/** Verifies a JWT against the site's published key set. */
async function verifyJwt(token: string) {
  const [header, payload, signature] = token.split(".");
  assert.ok(header && payload && signature, "not a JWT");
  const { kid } = JSON.parse(Buffer.from(header, "base64url").toString());
  const jwks = (await (
    await fetch(`${env("NWD_BASE_URL")}/api/auth/jwks`)
  ).json()) as { keys: Array<Record<string, unknown>> };
  const jwk = jwks.keys.find((key) => key.kid === kid);
  assert.ok(jwk, "signing key not published");
  assert.ok(
    verify(
      null,
      Buffer.from(`${header}.${payload}`),
      createPublicKey({ key: jwk as never, format: "jwk" }),
      Buffer.from(signature, "base64url"),
    ),
    "signature does not verify",
  );
  return JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<
    string,
    unknown
  >;
}

async function token() {
  assertLocal(env("NWD_BASE_URL"));
  const { status, body } = await tokenRequest({
    grant_type: "client_credentials",
    resource: AUDIENCE,
    scope: process.env.SCOPE ?? "certificates:read certificate_holders:read",
  });
  assert.strictEqual(status, 200, JSON.stringify(body));
  const claims = await verifyJwt(String(body.access_token));

  const resolved = await withDatabase(env("PGURI"), () =>
    Api.Connection.resolve({
      id: env("CONNECTION_ID"),
      oauthClientId: String(claims.client_id),
    }),
  );
  console.log(
    `RESULT ${JSON.stringify({
      claims: {
        aud: claims.aud,
        sub: claims.sub,
        client_id: claims.client_id,
        scope: claims.scope,
        grant: claims[`${AUDIENCE}/grant`],
        expiresIn: Number(claims.exp) - Number(claims.iat),
      },
      connection: resolved && {
        id: resolved.id,
        locationId: resolved.locationId,
        scopes: resolved.scopes,
        live: resolved.live,
        revoked: resolved.revokedAt !== null,
      },
    })}`,
  );
}

const SEED_LOCATION_ID = "dfcbd21d-285a-4caa-b0c9-168061bf2156";

async function makeAdmin(
  email: string,
  firstName: string,
  locations: string[],
) {
  const user = await User.getOrCreateFromEmail({
    email,
    displayName: firstName,
  });
  const person = await User.Person.getOrCreate({
    userId: user.id,
    firstName,
    lastName: "Testbeheerder",
    lastNamePrefix: null,
    dateOfBirth: new Date("1985-05-05").toISOString(),
    birthCity: "Sneek",
    birthCountry: "nl",
  });
  await User.setPrimaryPerson({ userId: user.id, personId: person.id });
  for (const locationId of locations) {
    await User.Person.createLocationLink({ personId: person.id, locationId });
    await User.Actor.upsert({
      locationId,
      personId: person.id,
      type: "location_admin",
    });
  }
}

async function fixtures() {
  const pgUri = env("PGURI");
  assertDisposableDatabase(pgUri);
  await withDatabase(pgUri, () =>
    withTransaction(async () => {
      // By handle, without the location's images: their URLs need the
      // storage client, which this script does not set up.
      const [existing] = await useQuery()
        .select({ id: s.location.id })
        .from(s.location)
        .where(eq(s.location.handle, "watersportcentrum-het-anker"));
      const anker =
        existing?.id ??
        (
          await Location.create({
            handle: "watersportcentrum-het-anker",
            name: "Watersportcentrum Het Anker",
            websiteUrl: "https://example.com",
          })
        ).id;
      // The seed's admin of Zeilschool de Optimist also runs Het Anker.
      await makeAdmin("info@zeilschool-de-optimist.nl", "Jan", [
        SEED_LOCATION_ID,
        anker,
      ]);
      await makeAdmin("kees@het-anker.test", "Kees", [anker]);
      console.log(`RESULT ${JSON.stringify({ anker })}`);
    }),
  );
}

const command = process.argv[2];
const commands: Record<string, () => Promise<void>> = {
  connect,
  token,
  fixtures,
};
const run = command ? commands[command] : undefined;
if (!run) {
  console.error("usage: oauth-test-client.ts connect | token | fixtures");
  process.exit(2);
}
await run();
if (command !== "connect") process.exit(0);
