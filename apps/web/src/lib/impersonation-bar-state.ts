import "server-only";
import { getSession } from "~/lib/auth/server";
import { isSystemAdmin } from "~/lib/authorization";
import { getUserOrThrow } from "~/lib/nwd";

export type ImpersonationBarState = {
  isImpersonating: boolean;
  impersonatedUser?: { id: string; email: string; displayName?: string };
};

/** What the impersonation bar shows, or `null` for anyone but a system admin. */
export async function getImpersonationBarState(): Promise<ImpersonationBarState | null> {
  // `getUserOrThrow` redirects to the login without a session.
  if (!(await getSession())) return null;

  const user = await getUserOrThrow();

  const isImpersonating = !!user._impersonation?.isImpersonating;
  const operatorEmail = isImpersonating
    ? user._impersonation?.originalUser?.email
    : user.email;

  if (!isSystemAdmin(operatorEmail)) return null;

  return {
    isImpersonating,
    impersonatedUser: isImpersonating
      ? {
          id: user.authUserId,
          email: user.email,
          displayName: user.displayName || undefined,
        }
      : undefined,
  };
}
