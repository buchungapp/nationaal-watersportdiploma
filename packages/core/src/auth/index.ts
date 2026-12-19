// Login on Better Auth (docs/designs/public-api-and-oauth-provider.md,
// track A).
export {
  type ApiAccessToken,
  verifyApiAccessToken,
} from "./api-access-token.ts";
export { sendAuthOtpEmail } from "./email.ts";
export { authServerMetadataResponse } from "./metadata.ts";
export {
  ACCESS_TOKEN_ALGORITHM,
  CONNECT_PAGE,
  GRANT_CLAIM,
  GRANT_CLAIM_CLIENT_CREDENTIALS,
  isOAuthProviderEnabled,
  isOAuthScope,
  OAUTH_SCOPES,
  type OAuthScope,
} from "./oauth-provider.ts";
export {
  findUserByEmail,
  getOrCreateUser,
  updateUserEmail,
} from "./repository.ts";
export {
  AUTH_OTP_EXPIRES_IN_SECONDS,
  type BetterAuthInstance,
  betterAuthSchema,
  createBetterAuthOptions,
  getAuthBaseUrl,
  getAuthSecret,
  getBetterAuth,
  handleAuthRequest,
  resolveAuthBaseUrl,
  resolveTrustedAuthOrigins,
  type Session,
} from "./runtime.ts";
export {
  IMPERSONATION_COOKIE,
  isImpersonating,
  isSystemAdmin,
} from "./staff.ts";
