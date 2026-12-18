// Helpers for tests that drive the OAuth provider in-process: the flow test
// here and the API's admission tests (`@nawadi/core/api-testing`). They call
// the auth handler with `Request` objects, so no server runs. Test code only.

import assert from "node:assert";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";
import { AUDIENCE } from "@nawadi/api-contract";
import type { GenericEndpointContext } from "better-auth";
import { makeSignature } from "better-auth/crypto";
import { signJWT } from "better-auth/plugins/jwt";

import { OAUTH_SCOPES } from "../../auth/oauth-provider.ts";
import { getBetterAuth } from "../../auth/runtime.ts";
import { approveConnectRequest } from "./connect.ts";

export const TEST_BASE_URL = "http://localhost:3000";
/** The issuer of tokens from an instance configured by `configureTestProvider`. */
export const TEST_ISSUER = `${TEST_BASE_URL}/api/auth`;
export const TEST_REDIRECT_URI = "https://partner.example/callback";
/** In apps/web's system admin list; the session is made directly. */
export const STAFF_EMAIL = "info@nationaalwatersportdiploma.nl";

export type TestUser = {
  id: string;
  email: string;
  name: string;
  headers: Headers;
};
export type TestApp = { id: string; clientId: string; secret: string };

/**
 * Test-only values, read when an auth instance is created: call it before
 * the first `getBetterAuth()`. The secret is new on every run, so signing
 * keys stored by an earlier run cannot be read: remove them first.
 */
export function configureTestProvider() {
  process.env.BETTER_AUTH_URL = TEST_BASE_URL;
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  process.env.OAUTH_PROVIDER_ENABLED = "1";
  delete process.env.RESEND_API_KEY;
}

/** A new private address, for requests the rate limiter should count apart. */
export function randomIp() {
  const [a, b, c] = randomBytes(3);
  return `10.${a}.${b}.${c}`;
}

/** Calls the auth handler at `/api/auth<path>`. */
export async function callAuth(
  path: string,
  init: {
    method?: string;
    headers?: Headers | Record<string, string>;
    query?: Record<string, string>;
    form?: Record<string, string>;
    json?: unknown;
    /** The client address; by default a new one for each request. */
    ip?: string;
  } = {},
) {
  const url = new URL(`/api/auth${path}`, TEST_BASE_URL);
  for (const [key, value] of Object.entries(init.query ?? {})) {
    url.searchParams.set(key, value);
  }
  const headers = new Headers(init.headers);
  // Each request from its own address unless the test names one: the rate
  // limiter (stored in the database, so it outlives a run) is not under test
  // elsewhere.
  headers.set("x-forwarded-for", init.ip ?? randomIp());
  let body: string | undefined;
  if (init.form) {
    headers.set("content-type", "application/x-www-form-urlencoded");
    body = new URLSearchParams(init.form).toString();
  } else if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  return getBetterAuth().handler(
    new Request(url, {
      method: init.method ?? (body ? "POST" : "GET"),
      headers,
      body,
      redirect: "manual",
    }),
  );
}

export async function sessionHeaders(userId: string) {
  const context = await getBetterAuth().$context;
  const session = await context.internalAdapter.createSession(userId);
  const signature = await makeSignature(session.token, context.secret);
  return new Headers({
    cookie: `${context.authCookies.sessionToken.name}=${session.token}.${signature}`,
  });
}

/** A Better Auth user (and with it a `public.user` row) with a session. */
export async function createTestUser(
  name: string,
  email: string,
): Promise<TestUser> {
  const context = await getBetterAuth().$context;
  const user = await context.internalAdapter.createUser(
    { email, name, emailVerified: true },
    { method: "admin" },
  );
  return { id: user.id, email, name, headers: await sessionHeaders(user.id) };
}

export function browser(headers?: Headers) {
  const result = new Headers(headers);
  result.set("accept", "text/html");
  result.set("sec-fetch-mode", "navigate");
  return result;
}

export function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function authorizeQuery(
  app: TestApp,
  challenge: string,
  overrides: Record<string, string | undefined> = {},
) {
  const query: Record<string, string> = {
    response_type: "code",
    client_id: app.clientId,
    redirect_uri: TEST_REDIRECT_URI,
    scope: OAUTH_SCOPES.join(" "),
    state: randomBytes(8).toString("hex"),
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: AUDIENCE,
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete query[key];
    else query[key] = value;
  }
  return query;
}

/** The `Location` header of a redirect, resolved against the base URL. */
export function redirectLocation(response: Response) {
  const header = response.headers.get("location");
  assert.ok(header, `no location header (status ${response.status})`);
  return new URL(header, TEST_BASE_URL);
}

/** Starts a connect flow as `user` and returns the signed query. */
export async function startConnect(
  user: TestUser,
  app: TestApp,
  scope = OAUTH_SCOPES.join(" "),
) {
  const { verifier, challenge } = pkce();
  const query = authorizeQuery(app, challenge, { scope });
  const response = await callAuth("/oauth2/authorize", {
    headers: browser(user.headers),
    query,
  });
  assert.strictEqual(response.status, 302);
  const next = redirectLocation(response);
  assert.strictEqual(next.origin, TEST_BASE_URL);
  assert.strictEqual(next.pathname, "/koppelen");
  assert.ok(next.searchParams.get("sig"));
  return { oauthQuery: next.search.slice(1), verifier, state: query.state };
}

/** A whole connect flow: authorize, then our approve action. */
export async function connect(
  user: TestUser,
  app: TestApp,
  locationId: string,
  scope = OAUTH_SCOPES.join(" "),
) {
  const started = await startConnect(user, app, scope);
  const result = await approveConnectRequest({
    headers: user.headers,
    oauthQuery: started.oauthQuery,
    locationId,
    displayName: user.name,
  });
  const url = new URL(result.url);
  assert.strictEqual(`${url.origin}${url.pathname}`, TEST_REDIRECT_URI);
  assert.strictEqual(url.searchParams.get("state"), started.state);
  const code = url.searchParams.get("code");
  assert.ok(code);
  return { ...result, code, verifier: started.verifier };
}

export function basic(app: TestApp, secret = app.secret) {
  return {
    authorization: `Basic ${Buffer.from(`${app.clientId}:${secret}`).toString("base64")}`,
  };
}

export function exchangeCode(
  app: TestApp,
  code: string,
  verifier: string,
  overrides: Record<string, string> = {},
) {
  return callAuth("/oauth2/token", {
    headers: basic(app),
    form: {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: TEST_REDIRECT_URI,
      resource: AUDIENCE,
      ...overrides,
    },
  });
}

export function clientCredentials(
  app: TestApp,
  form: Record<string, string> = { resource: AUDIENCE },
  secret = app.secret,
) {
  return callAuth("/oauth2/token", {
    headers: basic(app, secret),
    form: { grant_type: "client_credentials", ...form },
  });
}

/**
 * Signs a JWT with the provider's own current key, as `at+jwt`, with the
 * claims given. For tokens the provider would never issue (expired, another
 * audience, a user's token with odd claims), to check what the API refuses.
 * `iss` and `aud` default to the provider's issuer. `header` replaces the
 * protected header's fields other than `alg` and `kid` (by default
 * `typ: "at+jwt"`); without `typ` in it the token has none.
 */
export async function signWithProviderKey(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { typ: "at+jwt" },
) {
  const context = await getBetterAuth().$context;
  const plugin = context.getPlugin("jwt");
  assert.ok(plugin, "the jwt() plugin is not configured");
  return signJWT({ context } as GenericEndpointContext, {
    options: plugin.options,
    payload,
    header,
  });
}

/** Signs a JWT with a new Ed25519 key that the provider has never seen. */
export function signWithForeignKey(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
) {
  const { privateKey } = generateKeyPairSync("ed25519");
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${encode({ alg: "EdDSA", typ: "at+jwt", ...header })}.${encode(payload)}`;
  const signature = sign(null, Buffer.from(input), privateKey);
  return `${input}.${signature.toString("base64url")}`;
}

/** Decodes a JWT's header and payload without verifying it. */
export function decodeJwt(token: string) {
  const [header, payload] = token
    .split(".")
    .slice(0, 2)
    .map(
      (part) =>
        JSON.parse(Buffer.from(part, "base64url").toString()) as Record<
          string,
          unknown
        >,
    );
  assert.ok(header && payload, "not a JWT");
  return { header, payload };
}
