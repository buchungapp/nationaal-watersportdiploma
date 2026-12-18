import { z } from "zod";

import {
  isOAuthProviderEnabled,
  OAUTH_SCOPES,
  type OAuthScope,
} from "../../auth/oauth-provider.ts";

/** The library's admin and consent functions exist only with the switch on. */
export function requireOAuthProvider() {
  if (!isOAuthProviderEnabled()) {
    throw new Error("The OAuth provider is off (OAUTH_PROVIDER_ENABLED)");
  }
}

/** Known scopes, at least one, without duplicates, in a fixed order. */
export const scopesSchema = z
  .array(z.enum(OAUTH_SCOPES))
  .min(1)
  .transform((scopes) =>
    OAUTH_SCOPES.filter((scope) => scopes.includes(scope)),
  );

export function isSubset(
  scopes: readonly string[],
  ceiling: readonly string[],
): boolean {
  return scopes.every((scope) => ceiling.includes(scope));
}

export type { OAuthScope };
