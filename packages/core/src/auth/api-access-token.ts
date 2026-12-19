// Verifies the access tokens the API accepts (docs/designs/public-api-and-
// oauth-provider.md, C3): JWTs this provider issued with the client
// credentials grant, for the API's audience.

import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";
import { AUDIENCE } from "@nawadi/api-contract";
import { isAPIError } from "better-auth/api";

import {
  ACCESS_TOKEN_ALGORITHM,
  GRANT_CLAIM,
  GRANT_CLAIM_CLIENT_CREDENTIALS,
} from "./oauth-provider.ts";
import { type BetterAuthInstance, getBetterAuth } from "./runtime.ts";

/** RFC 9068 §2.1: the `typ` header of a JWT access token. */
const ACCESS_TOKEN_TYPE = "at+jwt";

export type ApiAccessToken =
  | {
      readonly status: "valid";
      /** The OAuth client the token was issued to. */
      readonly clientId: string;
      /** The scopes in the token, as issued. */
      readonly scopes: ReadonlyArray<string>;
    }
  /** Not a token of ours for the API: bad signature, expired, wrong issuer, audience or type, or not a JWT. */
  | { readonly status: "invalid" }
  /** A valid token for the API, but issued to a user (authorization code grant). */
  | { readonly status: "user_token" }
  /**
   * The signing keys could not be read, so nothing is known about the token:
   * the read did not finish within the library's five seconds, or a read
   * failed moments ago and no cached key set has the token's key id.
   */
  | { readonly status: "keys_unavailable" };

/**
 * How the library reports a key read that did not complete, as opposed to a
 * refused token (checked against @better-auth/core 1.8.0-beta.11,
 * `oauth2/verify`): jose's `JWKSTimeout` when the read takes longer than five
 * seconds, and a plain "JWKS fetch failed" when the last read failed less
 * than 30 seconds ago and the cached set cannot verify the token. A failed
 * read itself is rethrown as it is, for the caller to classify.
 */
function isKeyReadUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  return (
    code === "ERR_JWKS_TIMEOUT" ||
    (code === undefined && error.message === "JWKS fetch failed")
  );
}

const createVerifier = (auth: BetterAuthInstance) =>
  oauthProviderResourceClient(auth).getActions();
type Verifier = ReturnType<typeof createVerifier>;

// One verifier per auth instance. The library caches the key set per
// instance; in a deployed process `getBetterAuth()` hands out one instance
// (the process-wide database handle), so the keys are cached once.
const verifiers = new WeakMap<BetterAuthInstance, Verifier>();

function verifierFor(auth: BetterAuthInstance): Verifier {
  let verifier = verifiers.get(auth);
  if (verifier === undefined) {
    verifier = createVerifier(auth);
    verifiers.set(auth, verifier);
  }
  return verifier;
}

/**
 * Verifies a bearer token for the API.
 *
 * The signature is checked against this server's own keys, read in-process
 * through the auth instance: no HTTP request, and no database call while
 * the keys are cached. The library's cache keeps the key set for five
 * minutes, refetches it at once (at most every 30 seconds) for a key id it
 * does not know, and keeps using an expired set for up to ten minutes when a
 * refetch fails.
 *
 * A known limit: while the cached set is within its five minutes, the
 * library checks a key id it does not know against that set alone for 30
 * seconds after a refetch, also when that refetch failed. A token signed
 * with a key rotated in during an outage is then answered `invalid`, not
 * `keys_unavailable`, until the next refetch. Once the cached set has
 * expired, a failed refetch is no longer answered `invalid`: a read that
 * timed out, or a retry within those 30 seconds, is answered
 * `keys_unavailable` (see `isKeyReadUnavailable`), and the read's own error
 * (a failed database query, say) is thrown for the caller to classify.
 *
 * Pinned: the issuer of this auth instance (the provider's base URL, which in
 * production is the contract's `ISSUER`), the audience `AUDIENCE`, the
 * algorithm `ACCESS_TOKEN_ALGORITHM` and the type `at+jwt`. Then the token
 * must carry the grant claim with `client_credentials` and have `sub` equal
 * to `client_id`; together they refuse tokens issued to users (decision 14).
 *
 * Answers `keys_unavailable` when the keys could not be read in time.
 * Throws when reading the keys fails otherwise (for example, the database is
 * unreachable and no key set is cached).
 */
export async function verifyApiAccessToken(
  token: string,
): Promise<ApiAccessToken> {
  const auth = getBetterAuth();
  const { baseURL } = await auth.$context;

  let payload: Record<string, unknown>;
  try {
    payload = await verifierFor(auth).verifyBearerToken(token, {
      verifyOptions: {
        issuer: baseURL,
        audience: AUDIENCE,
        algorithms: [ACCESS_TOKEN_ALGORITHM],
        typ: ACCESS_TOKEN_TYPE,
      },
    });
  } catch (error) {
    // Every refusal of the token itself is a 401 from the library; anything
    // else is about reading the keys, not about the token.
    if (isAPIError(error) && error.statusCode === 401) {
      return { status: "invalid" };
    }
    if (isKeyReadUnavailable(error)) return { status: "keys_unavailable" };
    throw error;
  }

  const clientId = payload.client_id;
  if (typeof clientId !== "string" || clientId.length === 0) {
    return { status: "invalid" };
  }
  if (
    payload[GRANT_CLAIM] !== GRANT_CLAIM_CLIENT_CREDENTIALS ||
    payload.sub !== clientId
  ) {
    return { status: "user_token" };
  }
  const scopes =
    typeof payload.scope === "string"
      ? payload.scope.split(" ").filter((scope) => scope.length > 0)
      : [];
  return { status: "valid", clientId, scopes };
}
