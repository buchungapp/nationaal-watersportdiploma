// Authorization server metadata at the site root (RFC 8414,
// docs/designs/public-api-and-oauth-provider.md, C1 and C2). The provider
// serves it under its own base path; RFC 8414 §3.1 expects it at the origin's
// `/.well-known/oauth-authorization-server` with the issuer's path appended,
// which the web app routes here.

import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";

import { isOAuthProviderEnabled } from "./oauth-provider.ts";
import { getBetterAuth } from "./runtime.ts";

/**
 * The metadata document, through the library's helper for an issuer with a
 * base path; 404 with the provider off.
 */
export async function authServerMetadataResponse(
  request: Request,
): Promise<Response> {
  if (!isOAuthProviderEnabled()) {
    return new Response(null, { status: 404 });
  }
  return oauthProviderAuthServerMetadata(getBetterAuth())(request);
}
