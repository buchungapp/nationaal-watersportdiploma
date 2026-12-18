import "server-only";
import { Auth } from "@nawadi/core";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

/**
 * The Better Auth session of the person at the keyboard, or `null`. Read once
 * per request. Ignores impersonation: use `getUserOrThrow` for the user the
 * page acts as.
 */
export const getSession = cache(async () =>
  Auth.getBetterAuth().api.getSession({ headers: await headers() }),
);

/** As `getSession`, but sends a visitor without a session to the login. */
export async function requireSession() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}
