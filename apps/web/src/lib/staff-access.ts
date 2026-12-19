// Server-side role checks for the staff sections (/secretariaat and
// /penningmeester).
//
// The proxy also guards these paths, but only for requests to those paths. A
// server action can be posted to from any path, and a layout does not re-run on
// client-side navigation, so every staff page and every staff action checks the
// role itself with one of these helpers.
//
// The role is read from the `email` of the user `getUserOrThrow` returns, which
// for the person at the keyboard is the Better Auth session's address (proven
// with a login code), not public.user.email. While a system admin
// impersonates someone, that is the impersonated user, so the admin sees the
// staff sections exactly as that user would: never the system admin sections
// (a system admin cannot be impersonated), and the financial report only while
// impersonating a treasurer. Without a session, `getUserOrThrow` redirects
// to /login.

import { canViewFinancialReport, isSystemAdmin } from "./authorization";
import { getUserOrThrow } from "./nwd";

type CurrentUser = Awaited<ReturnType<typeof getUserOrThrow>>;

// Shown to the caller when a check fails. Deliberately generic: it says nothing
// about which role is missing or why.
export const STAFF_ACCESS_DENIED_MESSAGE = "Geen toegang";

export class StaffAccessDeniedError extends Error {
  constructor() {
    super(STAFF_ACCESS_DENIED_MESSAGE);
    this.name = "StaffAccessDeniedError";
  }
}

/**
 * For pages: the current user when they are a system admin, otherwise null.
 * The page renders its "no access" state on null.
 */
export async function getSystemAdminOrNull(): Promise<CurrentUser | null> {
  const user = await getUserOrThrow();
  return isSystemAdmin(user.email) ? user : null;
}

/**
 * For server actions and data functions: the current user when they are a
 * system admin; throws StaffAccessDeniedError otherwise.
 */
export async function requireSystemAdmin(): Promise<CurrentUser> {
  const user = await getSystemAdminOrNull();
  if (!user) {
    throw new StaffAccessDeniedError();
  }
  return user;
}

/**
 * For pages: the current user when they may see the financial report (the
 * treasurer or a system admin), otherwise null.
 */
export async function getFinancialReportViewerOrNull(): Promise<CurrentUser | null> {
  const user = await getUserOrThrow();
  return canViewFinancialReport(user.email) ? user : null;
}

/**
 * For server actions and data functions: the current user when they may see
 * the financial report; throws StaffAccessDeniedError otherwise.
 */
export async function requireFinancialReportViewer(): Promise<CurrentUser> {
  const user = await getFinancialReportViewerOrNull();
  if (!user) {
    throw new StaffAccessDeniedError();
  }
  return user;
}
