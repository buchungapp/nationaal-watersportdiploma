// The OAuth 2 provider behind the public API
// (docs/designs/public-api-and-oauth-provider.md, C1). Off unless
// OAUTH_PROVIDER_ENABLED is 1 or true; with the switch off, `runtime.ts`
// builds exactly the login-only instance.
//
// Every option below was checked against @better-auth/oauth-provider
// 1.8.0-beta.11. The flow test (models/api/flow.test.ts) is the guard on
// every upgrade.

import { AsyncLocalStorage } from "node:async_hooks";
import { oauthProvider } from "@better-auth/oauth-provider";
import {
  ACCESS_TOKEN_LIFETIME_SECONDS,
  AUDIENCE,
  AUTHORIZATION_CODE_LIFETIME_SECONDS,
  CONNECT_PAGE_PATH_MAX_LENGTH,
  SCOPE_CERTIFICATE_HOLDERS_READ,
  SCOPE_CERTIFICATES_READ,
} from "@nawadi/api-contract";
import { schema as s } from "@nawadi/db";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins/jwt";

import { isLocalDevelopmentRedirect } from "../models/api/redirect-uri.ts";
import { isImpersonating, isSystemAdmin } from "./staff.ts";

/** `OAUTH_PROVIDER_ENABLED=1` (or `true`), the values `API_V1_ENABLED` takes. */
export function isOAuthProviderEnabled(
  environment: Readonly<Record<string, string | undefined>> = process.env,
) {
  const value = environment.OAUTH_PROVIDER_ENABLED;
  return value === "1" || value === "true";
}

/**
 * The page that logs a visitor in, lets them pick a location and approves the
 * connection (C2). The library sends every interactive step here.
 */
export const CONNECT_PAGE = "/koppelen";

/**
 * The API scopes, and nothing else: no `openid`, `profile`, `email` or
 * `offline_access` until "Log in with NWD" is built, so no ID tokens and no
 * refresh tokens exist.
 */
export const OAUTH_SCOPES = [
  SCOPE_CERTIFICATES_READ,
  SCOPE_CERTIFICATE_HOLDERS_READ,
] as const;

export type OAuthScope = (typeof OAUTH_SCOPES)[number];

export function isOAuthScope(value: string): value is OAuthScope {
  return (OAUTH_SCOPES as readonly string[]).includes(value);
}

/**
 * Set on every token issued without a user, which is the client credentials
 * grant (the only grant without one that is enabled). The API requires it, so
 * a token issued to a user through the authorization code grant is refused
 * there (decision 14). Namespaced with the audience, as RFC 9068 suggests for
 * private claims.
 */
export const GRANT_CLAIM = `${AUDIENCE}/grant`;
export const GRANT_CLAIM_CLIENT_CREDENTIALS = "client_credentials";

/**
 * Access tokens are signed with EdDSA over Ed25519: the jwt() plugin's
 * default, stated here so the API's verifier pins the same value.
 */
export const ACCESS_TOKEN_ALGORITHM = "EdDSA";
const ACCESS_TOKEN_CURVE = "Ed25519";

/**
 * Every client is owned by NWD, not by the staff member who created it.
 * Otherwise deleting that account would delete the client.
 */
const CLIENT_OWNER = "nwd";

/** What a system admin may do with a client; everything else is refused. */
const STAFF_CLIENT_ACTIONS = new Set([
  "create",
  "update",
  "rotate",
  "configure-client-credentials-scopes",
]);

/**
 * Endpoints the HTTP handler answers with 404. Server code still calls the
 * ones it needs through `auth.api` (`disabledPaths` applies to the router
 * only). Clients are managed on the staff page and consent through our own
 * connections, never through the library's self-service endpoints.
 */
const DISABLED_PATHS = [
  // Dynamic and self-service client registration and management.
  "/oauth2/register",
  "/oauth2/create-client",
  "/oauth2/get-client",
  "/oauth2/get-clients",
  "/oauth2/update-client",
  "/oauth2/delete-client",
  "/oauth2/client/rotate-secret",
  "/oauth2/client/rotate-keys",
  "/oauth2/public-client",
  "/oauth2/public-client-prelogin",
  // The library's consent list, update and delete.
  "/oauth2/get-consent",
  "/oauth2/get-consents",
  "/oauth2/update-consent",
  "/oauth2/delete-consent",
  // OpenID Connect surface; waits for "Log in with NWD".
  "/oauth2/userinfo",
  "/oauth2/end-session",
  "/oauth2/end-session/confirm",
  // The jwt() plugin's session-to-JWT endpoint. Tokens come from
  // /oauth2/token only.
  "/token",
  // Token introspection and revocation. The API verifies its self-contained
  // tokens against the published keys and never asks the provider; such a
  // token cannot be revoked one by one (the API checks the app and the
  // connection on every request instead).
  "/oauth2/introspect",
  "/oauth2/revoke",
  // The approve and deny steps. Only the connect page's actions call them,
  // in-process (models/api/connect.ts), with the approval context set.
  "/oauth2/continue",
  "/oauth2/consent",
  // Pushed authorization requests (RFC 9126): not offered.
  "/oauth2/par",
  // The library's own copy of the discovery document under the base path.
  // It is served at the site root (metadata.ts), where RFC 8414 §3.1 places
  // it, without the endpoints closed here.
  "/.well-known/oauth-authorization-server",
];

/**
 * Discovery entries for what we do not offer. The library always lists them
 * and has no option to leave them out, so `metadata.ts` removes them. An
 * OAuth library that reads the document may otherwise pick one of them.
 */
export const UNSERVED_METADATA_KEYS = [
  // Endpoints that `DISABLED_PATHS` closes.
  "introspection_endpoint",
  "introspection_endpoint_auth_methods_supported",
  "introspection_endpoint_auth_signing_alg_values_supported",
  "revocation_endpoint",
  "revocation_endpoint_auth_methods_supported",
  "revocation_endpoint_auth_signing_alg_values_supported",
  // Signing algorithms for client assertions (`private_key_jwt`). Every
  // client authenticates with HTTP Basic, and RFC 8414 §2 asks for this
  // entry only when a JWT-based method is listed.
  "token_endpoint_auth_signing_alg_values_supported",
  // DPoP (RFC 9449). The API takes bearer tokens only, and the token
  // endpoint ignores a proof on the client credentials grant (see the
  // `bearer-tokens-only` plugin).
  "dpop_signing_alg_values_supported",
  // OpenID Connect logout. No OpenID Connect surface exists until "Log in
  // with NWD" (see `DISABLED_PATHS`).
  "backchannel_logout_supported",
  "backchannel_logout_session_supported",
  "frontchannel_logout_supported",
  "frontchannel_logout_session_supported",
] as const;

/**
 * The one client authentication method every client is registered for, and
 * the only one discovery lists (`advertisedMetadata`). A secret sent as form
 * parameters (`client_secret_post`) is refused.
 */
export const CLIENT_AUTH_METHOD = "client_secret_basic";

/**
 * Rate limits of the provider's two open endpoints, per IP address, in the
 * auth instance's limiter (`runtime.ts`). Both are the plugin's defaults,
 * stated here so an upgrade cannot change them unnoticed.
 *
 * The token endpoint: 20 requests a minute. A partner's server needs one
 * token an hour plus one exchange per school that connects; guessing a
 * client secret needs many orders of magnitude more.
 */
const TOKEN_RATE_LIMIT = { window: 60, max: 20 };
/**
 * The authorize endpoint: 30 requests a minute. One per connect attempt from
 * an administrator's browser, so a school's network with several
 * administrators connecting at once stays well below it.
 */
const AUTHORIZE_RATE_LIMIT = { window: 60, max: 30 };

/** The adapter models of the jwt() and oauth-provider plugins. */
const oauthProviderSchema = {
  jwks: s.betterAuthJwks,
  oauthClient: s.betterAuthOauthClient,
  oauthResource: s.betterAuthOauthResource,
  oauthClientResource: s.betterAuthOauthClientResource,
  oauthRefreshToken: s.betterAuthOauthRefreshToken,
  oauthAccessToken: s.betterAuthOauthAccessToken,
  oauthConsent: s.betterAuthOauthConsent,
  oauthClientAssertion: s.betterAuthOauthClientAssertion,
};

type Approval = {
  userId: string;
  sessionId: string;
  connectionId: string;
};

const approval = new AsyncLocalStorage<Approval>();

/**
 * Runs `job` as our approve action for this user, session and connection.
 * Only inside it does the library continue past the connect page, and only
 * with this connection as the consent's reference.
 */
export function runAsConnectApproval<T>(
  entry: Approval,
  job: () => Promise<T>,
): Promise<T> {
  return approval.run(entry, job);
}

function isOwnApproval(user: { id: string }, session: { id: string }) {
  const active = approval.getStore();
  return (
    active !== undefined &&
    active.userId === user.id &&
    active.sessionId === session.id
  );
}

function isStaff(
  user: { email?: unknown } | undefined,
  headers: Headers,
): boolean {
  return (
    typeof user?.email === "string" &&
    isSystemAdmin(user.email) &&
    !isImpersonating(headers)
  );
}

/** Whether an authorization request asks for a new sign-in. */
export function requiresNewSignIn(query: {
  prompt?: string;
  max_age?: number | string;
}) {
  const prompts = new Set(query.prompt?.split(" ").filter(Boolean));
  return (
    prompts.has("login") || prompts.has("create") || query.max_age !== undefined
  );
}

/**
 * The longest the connect page's address can be for an authorization
 * request: `/koppelen?` and the signed query the provider builds from it.
 * The provider signs every request parameter and adds `exp` (Unix seconds),
 * `ba_iat` (milliseconds), `ba_pl` (the session id, on the consent step), one
 * `ba_param` per parameter name and `sig` (checked against
 * @better-auth/oauth-provider 1.8.0-beta.11, `signParams`). The added values
 * are counted at the longest they can be; the flow test checks the bound
 * against the addresses the provider actually sends.
 */
export function connectPagePathLength(query: Record<string, unknown>): number {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value == null) continue;
    for (const item of Array.isArray(value) ? value : [value])
      params.append(
        key,
        key === "claims" && typeof item === "object"
          ? JSON.stringify(item)
          : String(item),
      );
  }
  // Ten and thirteen digits last until the year 2286.
  params.set("exp", "9".repeat(10));
  params.set("ba_iat", "9".repeat(13));
  // A session id is a uuid (`generateId: "uuid"` in runtime.ts).
  params.set("ba_pl", "0".repeat(36));
  for (const name of new Set([...params.keys(), "ba_param"]))
    params.append("ba_param", name);
  // HMAC-SHA-256 in base64 is 44 characters, at most three each once encoded.
  params.set("sig", "/".repeat(44));
  return `${CONNECT_PAGE}?${params}`.length;
}

function createOAuthProviderPlugins() {
  return [
    // EdDSA (Ed25519), the plugin's default. No `set-auth-jwt` header on
    // session reads: nothing uses session JWTs.
    jwt({
      disableSettingJwtHeader: true,
      jwks: {
        keyPairConfig: { alg: ACCESS_TOKEN_ALGORITHM, crv: ACCESS_TOKEN_CURVE },
      },
    }),
    oauthProvider({
      scopes: [...OAUTH_SCOPES],
      grantTypes: ["authorization_code", "client_credentials"],
      // Discovery lists only HTTP Basic. Without this it lists every method
      // the library supports, `client_secret_post` and `private_key_jwt`
      // included, and the token endpoint refuses those for our clients.
      advertisedMetadata: {
        token_endpoint_auth_methods_supported: [CLIENT_AUTH_METHOD],
      },
      loginPage: CONNECT_PAGE,
      consentPage: CONNECT_PAGE,
      postLogin: {
        page: CONNECT_PAGE,
        // False only when our approve action continues the request for the
        // same user and session. The library calls this again on every
        // continue; returning true there would send the user round in a
        // circle without ever issuing a code.
        shouldRedirect: ({ user, session, isContinuation }) =>
          !(isContinuation && isOwnApproval(user, session)),
        // The consent is stored under the connection id. The library only
        // asks once `shouldRedirect` returned false, so outside our approve
        // action this is never reached; throwing keeps it that way.
        consentReferenceId: ({ user, session, consent }) => {
          const active = approval.getStore();
          if (!active || !isOwnApproval(user, session)) {
            throw new APIError("FORBIDDEN", {
              error: "access_denied",
              error_description: "approve the connection on the connect page",
            });
          }
          if (
            consent?.referenceId !== undefined &&
            consent.referenceId !== active.connectionId
          ) {
            throw new APIError("FORBIDDEN", {
              error: "access_denied",
              error_description: "the reference is not this connection",
            });
          }
          return active.connectionId;
        },
      },
      // A request that asks for a new sign-in (`prompt=login`,
      // `prompt=create`, or `max_age`) is refused back to the app with
      // `login_required`, the error OIDC Core §3.1.2.1 names for a server
      // that cannot reauthenticate. The connect page cannot force a new
      // login: it shows a signed-in admin the approval screen, and after
      // approving the library would send them to log in again, round and
      // round. Runs before the user is sent anywhere.
      //
      // A request whose connect page address would be longer than
      // `CONNECT_PAGE_PATH_MAX_LENGTH` is refused with `invalid_request`
      // (RFC 6749 §4.1.2.1), so every request that reaches the connect page
      // can be approved, also after the detour through the login. `ctx.query`
      // still holds any client credentials the request carried, which the
      // provider signs along.
      beforeAuthorization: ({ query, ctx }) => {
        if (requiresNewSignIn(query)) {
          throw new APIError("BAD_REQUEST", {
            error: "login_required",
            error_description:
              "a new sign-in cannot be required: send the request without prompt=login, prompt=create or max_age",
          });
        }
        const signed = { ...(ctx.query as object | undefined), ...query };
        if (connectPagePathLength(signed) > CONNECT_PAGE_PATH_MAX_LENGTH) {
          throw new APIError("BAD_REQUEST", {
            error: "invalid_request",
            error_description:
              "the authorization request is too long: shorten state or the other parameters",
          });
        }
      },
      // One protected resource, the API. Per-client resource enforcement
      // stays on (the default): a client must be linked to it.
      resources: [
        {
          identifier: AUDIENCE,
          name: "NWD API v1",
          allowedScopes: [...OAUTH_SCOPES],
        },
      ],
      accessTokenExpiresIn: ACCESS_TOKEN_LIFETIME_SECONDS,
      m2mAccessTokenExpiresIn: ACCESS_TOKEN_LIFETIME_SECONDS,
      // The lifetime of an authorization code and, in this plugin, also of
      // the signed connect request (CONNECT_REQUEST_LIFETIME_SECONDS in the
      // contract, which is this value).
      codeExpiresIn: AUTHORIZATION_CODE_LIFETIME_SECONDS,
      rateLimit: {
        token: TOKEN_RATE_LIMIT,
        authorize: AUTHORIZE_RATE_LIMIT,
      },
      // Exact https redirect addresses; plain http only on exactly localhost
      // or 127.0.0.1, in every environment, for a partner's development setup
      // against production (as Google's and Microsoft Entra's localhost
      // exception for web apps). `redirectUriProblem` applies the same rule.
      allowInsecureRedirectUri: isLocalDevelopmentRedirect,
      allowDynamicClientRegistration: false,
      allowUnauthenticatedClientRegistration: false,
      clientPrivileges: ({ headers, action, user }) =>
        STAFF_CLIENT_ACTIONS.has(action) && isStaff(user, headers),
      // Creating a client links it to the API resource ("link"). Nothing
      // else about resources is managed at runtime.
      resourcePrivileges: ({ headers, action, user }) =>
        action === "link" && isStaff(user, headers),
      clientReference: () => CLIENT_OWNER,
      // The app learns the connection id from the code grant's token
      // response (decision 13), as Stripe does with `stripe_user_id`.
      customTokenResponseFields: ({ grantType, verificationValue }) =>
        grantType === "authorization_code" && verificationValue?.referenceId
          ? { connection_id: verificationValue.referenceId }
          : {},
      // `user` is undefined only when no user applies: the client
      // credentials grant. A user-bound token never carries the claim.
      customAccessTokenClaims: ({ user }) =>
        user === undefined
          ? { [GRANT_CLAIM]: GRANT_CLAIM_CLIENT_CREDENTIALS }
          : {},
    }),
    // The token endpoint ignores a DPoP proof on the client credentials
    // grant, so the token is a bearer token, with `token_type` `Bearer`
    // (RFC 9449 §5): the API takes bearer tokens only. The provider plugin
    // binds a token to the proof's key whenever a proof is sent and has no
    // setting to stop that; the API would then refuse the token. The
    // authorization code grant keeps the plugin's handling: a code bound with
    // `dpop_jkt` needs its proof, and its token is not one the API takes.
    // cspell:ignore dpop
    {
      id: "bearer-tokens-only",
      async onRequest(request: Request) {
        if (
          request.method !== "POST" ||
          !request.headers.has("dpop") ||
          !new URL(request.url).pathname.endsWith("/oauth2/token")
        )
          return;
        const form = new URLSearchParams(await request.clone().text());
        if (form.get("grant_type") !== "client_credentials") return;
        const headers = new Headers(request.headers);
        headers.delete("dpop");
        return { request: new Request(request, { headers }) };
      },
    },
  ];
}

/**
 * What `runtime.ts` adds to the Better Auth options: nothing with the switch
 * off, the plugins, their tables and the closed paths with it on.
 */
export function oauthProviderSettings() {
  if (!isOAuthProviderEnabled()) {
    return {
      schema: {},
      options: {},
      plugins: [] as ReturnType<typeof createOAuthProviderPlugins>,
    };
  }
  return {
    schema: oauthProviderSchema,
    options: {
      disabledPaths: DISABLED_PATHS,
    },
    plugins: createOAuthProviderPlugins(),
  };
}
