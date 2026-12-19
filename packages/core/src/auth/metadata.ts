// Authorization server metadata at the site root (RFC 8414,
// docs/designs/public-api-and-oauth-provider.md, C1 and C2). The provider
// serves it under its own base path; RFC 8414 §3.1 expects it at the origin's
// `/.well-known/oauth-authorization-server` with the issuer's path appended,
// which the web app routes here.

import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";

import {
  isOAuthProviderEnabled,
  UNSERVED_METADATA_KEYS,
} from "./oauth-provider.ts";
import { getBetterAuth } from "./runtime.ts";

/**
 * The metadata document, through the library's helper for an issuer with a
 * base path, without the entries for what we do not offer
 * (`UNSERVED_METADATA_KEYS`: introspection, revocation, client assertions,
 * DPoP, OpenID Connect logout); 404 with the provider off. The client
 * authentication methods are narrowed by the plugin's `advertisedMetadata`.
 */
export async function authServerMetadataResponse(
  request: Request,
): Promise<Response> {
  if (!isOAuthProviderEnabled()) {
    return new Response(null, { status: 404 });
  }
  const response = await oauthProviderAuthServerMetadata(getBetterAuth())(
    request,
  );
  const document = (await response.json()) as Record<string, unknown>;
  for (const key of UNSERVED_METADATA_KEYS) delete document[key];
  return new Response(JSON.stringify(document), {
    status: response.status,
    headers: response.headers,
  });
}
