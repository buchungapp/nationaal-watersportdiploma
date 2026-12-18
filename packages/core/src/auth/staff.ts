// Who may manage API apps (docs/designs/public-api-and-oauth-provider.md,
// C1: `clientPrivileges`).
//
// The list is the one `isSystemAdmin` in apps/web/src/lib/authorization.ts
// uses. Core decides here because the OAuth provider asks core, not the web
// app, whether a session may create or change a client.
// TODO(C2): make apps/web import `isSystemAdmin` from here, so the list
// exists once.

const SYSTEM_ADMIN_EMAILS: readonly string[] = [
  "maurits@buchung.nl",
  "jeroen@buchung.nl",
  "info@nationaalwatersportdiploma.nl",
];

/** The same exact-match rule as the web app's `isSystemAdmin`. */
export function isSystemAdmin(email: string | null | undefined): boolean {
  return !!email && SYSTEM_ADMIN_EMAILS.includes(email);
}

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
