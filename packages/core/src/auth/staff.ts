// Who may manage API apps (docs/designs/public-api-and-oauth-provider.md,
// C1: `clientPrivileges`). Core decides here because the OAuth provider asks
// core, not the web app, whether a session may create or change a client. The
// list itself lives in @nawadi/lib, shared with the web app's role checks.

import { staff } from "@nawadi/lib";

export const isSystemAdmin = staff.isSystemAdmin;

/**
 * The cookie the web app sets while a system admin impersonates someone
 * (apps/web/src/lib/nwd.ts). Its presence is enough: an impersonating admin
 * acts as someone else and may not manage apps or approve connections.
 */
export const IMPERSONATION_COOKIE = "impersonated_user_id";

export function isImpersonating(headers: Headers): boolean {
  const cookie = headers.get("cookie");
  if (!cookie) return false;
  return cookie
    .split(";")
    .some((part) => part.trim().startsWith(`${IMPERSONATION_COOKIE}=`));
}
