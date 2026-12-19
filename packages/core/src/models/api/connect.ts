// The connect page's server side (docs/designs/public-api-and-oauth-
// provider.md, C1 and C2). The page (`/koppelen`) reads the request with
// `readConnectRequest`; its "Toestaan" action calls `approveConnectRequest`
// and its "Weigeren" action `denyConnectRequest`.

import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";

import {
  CONNECT_PAGE,
  isOAuthScope,
  runAsConnectApproval,
} from "../../auth/oauth-provider.ts";
import {
  getAuthBaseUrl,
  getAuthSecret,
  getBetterAuth,
} from "../../auth/runtime.ts";
import { isImpersonating } from "../../auth/staff.ts";
import { withTransaction } from "../../contexts/index.ts";
import * as App from "./app.ts";
import * as Connection from "./connection.ts";
import { isSubset, requireOAuthProvider } from "./shared.ts";

/**
 * Why a connect action was refused. The web app maps each reason to a fixed
 * Dutch text; library and database messages never reach the browser.
 */
export type ConnectRefusal =
  | "not_signed_in"
  | "impersonating"
  | "invalid_request"
  | "app_unavailable"
  | "provider_refused";

export class ConnectRequestError extends Error {
  constructor(readonly reason: ConnectRefusal) {
    super(`Connect request refused: ${reason}`);
    this.name = "ConnectRequestError";
  }
}

/**
 * The request behind a signed query from the authorize endpoint, or null when
 * the signature does not verify, it has expired (after
 * `CONNECT_REQUEST_LIFETIME_SECONDS`), or its app is unknown, deleted or
 * suspended, or asks for more than its ceiling. The client id and scopes
 * always come from here, never from form fields.
 */
export async function readConnectRequest(oauthQuery: string) {
  requireOAuthProvider();
  if (!(await verifyOAuthQueryParams(oauthQuery, getAuthSecret()))) {
    return null;
  }

  const query = new URLSearchParams(oauthQuery);
  const clientId = query.get("client_id");
  const redirectUri = query.get("redirect_uri");
  const requested = query.get("scope")?.split(" ").filter(Boolean) ?? [];
  if (!clientId || !redirectUri || requested.length === 0) return null;
  if (!requested.every(isOAuthScope)) return null;

  const app = await App.byClientId(clientId);
  if (!app || app.suspendedAt || !isSubset(requested, app.maxScopes)) {
    return null;
  }

  return {
    clientId,
    redirectUri,
    scopes: requested,
    app: { id: app.id, name: app.name, vendorName: app.vendorName },
  };
}

async function requireOwnSession(headers: Headers) {
  // The library stores consent under the real session user, so every check
  // must be about that person: no impersonation, and the session is read
  // from Better Auth itself.
  if (isImpersonating(headers)) throw new ConnectRequestError("impersonating");
  const session = await getBetterAuth().api.getSession({
    headers: new Headers(headers),
  });
  if (!session) throw new ConnectRequestError("not_signed_in");
  return session;
}

/** True when `url` sends the browser back to the app with a code. */
function isCodeRedirect(url: URL, redirectUri: string) {
  const expected = new URL(redirectUri);
  return (
    url.origin === expected.origin &&
    url.pathname === expected.pathname &&
    url.searchParams.has("code") &&
    !url.searchParams.has("error")
  );
}

/**
 * Approves the connect request for `locationId` on behalf of the signed-in
 * user and returns where to send the browser: back to the app, with a code.
 *
 * The caller has checked, just now, that the session user is a location
 * admin of `locationId`; `displayName` is that person's name, kept on the
 * connection.
 *
 * In one transaction: the connection is written (or reused), then the
 * library's continue call runs inside our approval context, so
 * `postLogin.shouldRedirect` lets it through and `consentReferenceId` names
 * this connection. When the library asks for consent, consent is given for
 * all requested scopes; when it finds a consent stored earlier by this user
 * for this connection, it answers with the code at once. Any other answer
 * rolls everything back.
 */
export async function approveConnectRequest(input: {
  headers: Headers;
  oauthQuery: string;
  locationId: string;
  displayName: string;
}) {
  requireOAuthProvider();
  const session = await requireOwnSession(input.headers);
  const request = await readConnectRequest(input.oauthQuery);
  if (!request) throw new ConnectRequestError("invalid_request");

  return withTransaction(async () => {
    const connection = await Connection.approve({
      appId: request.app.id,
      locationId: input.locationId,
      scopes: request.scopes,
      userId: session.user.id,
      displayName: input.displayName,
    });

    const url = await runAsConnectApproval(
      {
        userId: session.user.id,
        sessionId: session.session.id,
        connectionId: connection.id,
      },
      async () => {
        const auth = getBetterAuth();
        const origin = new URL(getAuthBaseUrl()).origin;

        // The library writes to the headers it is given; each call gets its
        // own copy.
        const next = await auth.api.oauth2Continue({
          headers: new Headers(input.headers),
          body: { postLogin: true, oauth_query: input.oauthQuery },
        });
        let target = new URL(next.url, origin);

        if (
          target.origin === origin &&
          target.pathname === CONNECT_PAGE &&
          target.searchParams.has("sig")
        ) {
          const consent = await auth.api.oauth2Consent({
            headers: new Headers(input.headers),
            body: { accept: true, oauth_query: target.search.slice(1) },
          });
          target = new URL(consent.url, origin);
        }

        if (!isCodeRedirect(target, request.redirectUri)) {
          throw new ConnectRequestError("provider_refused");
        }
        return target.href;
      },
    );

    return { url, connectionId: connection.id };
  });
}

/**
 * Declines the connect request and returns where to send the browser: back
 * to the app with `access_denied`. Also used when the user is admin of no
 * location.
 */
export async function denyConnectRequest(input: {
  headers: Headers;
  oauthQuery: string;
}) {
  requireOAuthProvider();
  await requireOwnSession(input.headers);
  if (!(await verifyOAuthQueryParams(input.oauthQuery, getAuthSecret()))) {
    throw new ConnectRequestError("invalid_request");
  }
  const result = await getBetterAuth().api.oauth2Consent({
    headers: new Headers(input.headers),
    body: { accept: false, oauth_query: input.oauthQuery },
  });
  return { url: new URL(result.url, getAuthBaseUrl()).href };
}
