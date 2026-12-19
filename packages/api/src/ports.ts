/**
 * The three functions the transport needs from the OAuth provider and the
 * connection records. `admission.ts` has the real ones; `refusingPorts`
 * stand in while the provider is off.
 */

/**
 * Why a token was refused. Every reason answers 401 `unauthorized`; the
 * reason goes to the log line only, so an app learns nothing it could probe
 * with.
 */
export type TokenRefusal =
  /** No `Authorization: Bearer` header. */
  | "missing_token"
  /** Not a valid token for this API: bad signature, expired, wrong issuer or audience. */
  | "invalid_token"
  /** A valid token, but not issued with the client credentials grant (decision 14). */
  | "user_token";

export type PrincipalResolution =
  | {
      readonly status: "authenticated";
      /**
       * The OAuth client id the token was issued to. One client per app, so
       * the per-app rate limit counts on it.
       */
      readonly clientId: string;
      /** The scopes in the token. Unknown scopes are ignored. */
      readonly scopes: ReadonlyArray<string>;
    }
  | { readonly status: "refused"; readonly reason: TokenRefusal }
  /**
   * The signing keys could not be read in time, so the token could not be
   * checked: 503 `service_unavailable`, as for an unreachable database.
   */
  | { readonly status: "unavailable" };

/**
 * (a) Verifies the bearer token of a request. It must not read the body, and
 * it runs before any rate limit, so it must not call the database per
 * request: the signing keys are cached in the process. Throwing counts as an
 * internal error (500), or 503 when the database is unreachable.
 */
export type ResolvePrincipal = (
  request: Request,
) => Promise<PrincipalResolution>;

export interface ResolvedConnection {
  readonly connectionId: string;
  readonly appId: string;
  readonly location: {
    readonly id: string;
    readonly handle: string;
    /** The stored name; the API falls back to the handle when it is empty. */
    readonly name: string | null;
  };
  /** The scopes the location approved on this connection. */
  readonly scopes: ReadonlyArray<string>;
  /** The app's current scope ceiling. */
  readonly appScopes: ReadonlyArray<string>;
  /** UTC with six fractional digits, for example `2026-05-01T09:30:00.123456Z`. */
  readonly connectedAt: string;
}

export type ConnectionResolution =
  | { readonly status: "active"; readonly connection: ResolvedConnection }
  /** The app is suspended or deleted: 401 `unauthorized`, as for a bad token. */
  | { readonly status: "app_inactive" }
  /**
   * The connection is unknown, belongs to another app, was revoked, or its
   * location was deleted: 403 `connection_inactive`. One status for all, so
   * an app cannot probe for ids.
   */
  | { readonly status: "connection_inactive" };

/**
 * (b) Loads the connection named in `NWD-Connection` for the client the token
 * was issued to: `Connection.resolve({ id, oauthClientId })`. The connection
 * id is already a syntactically valid uuid. Throwing counts as an internal
 * error (500), or 503 when the database is unreachable.
 */
export type ResolveConnection = (input: {
  readonly connectionId: string;
  readonly clientId: string;
}) => Promise<ConnectionResolution>;

/**
 * (c) Records that a connection was used (`Connection.touch`). Runs after the
 * response is sent, for every request whose connection resolved as active.
 * A failure is logged as `api_touch_failed` and otherwise ignored.
 */
export type TouchConnection = (connectionId: string) => Promise<void>;

export interface AdmissionPorts {
  readonly resolvePrincipal: ResolvePrincipal;
  readonly resolveConnection: ResolveConnection;
  readonly touchConnection: TouchConnection;
}

/**
 * The ports while the OAuth provider is off: every token is refused, so no
 * request ever reaches a connection. No token can be obtained then.
 */
export const refusingPorts: AdmissionPorts = {
  resolvePrincipal: async () => ({
    status: "refused",
    reason: "invalid_token",
  }),
  resolveConnection: async () => ({ status: "connection_inactive" }),
  touchConnection: async () => {},
};
