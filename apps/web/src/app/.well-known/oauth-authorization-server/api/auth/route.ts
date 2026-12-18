import { Auth } from "@nawadi/core";

// OAuth 2.0 authorization server metadata (RFC 8414) for the issuer
// https://www.nationaalwatersportdiploma.nl/api/auth: §3.1 places it at
// /.well-known/oauth-authorization-server followed by the issuer's path.
// 404 while the OAuth provider is off. OpenID discovery waits for
// "Log in with NWD".
export function GET(request: Request) {
  return Auth.authServerMetadataResponse(request);
}
