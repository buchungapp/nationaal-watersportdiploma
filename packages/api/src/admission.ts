import { Api, Auth } from "@nawadi/core";

import { untraced } from "./core-bridge.ts";
import {
  type AdmissionPorts,
  type ConnectionResolution,
  type PrincipalResolution,
  refusingPorts,
} from "./ports.ts";

/** The credentials after `Bearer`; the scheme is case-insensitive (RFC 7235 §2.1). */
const BEARER = /^Bearer\s+(.*)$/i;

/**
 * The real admission: tokens from our own OAuth provider, connections from
 * `api_connection`. Database work runs without tracing, as the handlers' does
 * (see `untraced`).
 */
export const providerPorts: AdmissionPorts = {
  async resolvePrincipal(request): Promise<PrincipalResolution> {
    const token = BEARER.exec(
      request.headers.get("authorization") ?? "",
    )?.[1]?.trim();
    if (!token) return { status: "refused", reason: "missing_token" };

    const result = await untraced(() => Auth.verifyApiAccessToken(token));
    switch (result.status) {
      case "valid":
        return {
          status: "authenticated",
          clientId: result.clientId,
          scopes: result.scopes,
        };
      case "user_token":
        return { status: "refused", reason: "user_token" };
      case "invalid":
        return { status: "refused", reason: "invalid_token" };
      case "keys_unavailable":
        return { status: "unavailable" };
    }
  },

  async resolveConnection({
    connectionId,
    clientId,
  }): Promise<ConnectionResolution> {
    const row = await untraced(() =>
      Api.Connection.resolve({ id: connectionId, oauthClientId: clientId }),
    );
    // The app first: a suspended or deleted app is refused as a whole (401),
    // whatever the state of this connection, also one that does not exist.
    if (row === null) {
      const app = await untraced(() => Api.App.byClientId(clientId));
      // Otherwise unknown, or another app's: the same answer, so ids cannot
      // be probed.
      return app === null || app.suspendedAt !== null
        ? { status: "app_inactive" }
        : { status: "connection_inactive" };
    }
    if (row.app.suspendedAt !== null || row.app.deletedAt !== null)
      return { status: "app_inactive" };
    // Revoked, or its location was deleted.
    if (!row.live) return { status: "connection_inactive" };
    return {
      status: "active",
      connection: {
        connectionId: row.id,
        appId: row.app.id,
        location: row.location,
        scopes: row.scopes,
        appScopes: row.app.maxScopes,
        connectedAt: row.connectedAt,
      },
    };
  },

  touchConnection: (connectionId) =>
    untraced(() => Api.Connection.touch(connectionId)),
};

/**
 * The ports the web app's mount passes in: the real ones while the OAuth
 * provider is on (`OAUTH_PROVIDER_ENABLED=1`), otherwise the refusing ones,
 * since no token can be issued and no key set exists.
 */
export function admissionPorts(
  environment: Readonly<Record<string, string | undefined>>,
): AdmissionPorts {
  return Auth.isOAuthProviderEnabled(environment)
    ? providerPorts
    : refusingPorts;
}
