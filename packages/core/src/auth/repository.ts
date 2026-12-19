import { schema as s } from "@nawadi/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { useQuery, withTransaction } from "../contexts/index.ts";
import {
  possibleSingleRow,
  singleRow,
  uuidSchema,
  withZod,
  wrapCommand,
  wrapQuery,
} from "../utils/index.ts";

// Accounts live in two tables with the same id: better_auth."user" (login)
// and public."user" (the application's user). These functions write both
// with plain statements on `useQuery()`, so they join the caller's
// transaction; without one they open their own, so both rows are written
// together or not at all.
//
// Emails are lower-cased on the way in; better_auth."user".email is unique on
// that form.

const emailSchema = z.string().trim().toLowerCase().email();

/** Better Auth requires a name; the same fallback as the sync statement. */
function resolveName(email: string, displayName?: string) {
  return displayName?.trim() || email.split("@")[0] || "Gebruiker";
}

// Read committed, not the serializable default of `withTransaction`: two
// concurrent calls for one address must both succeed. The second waits on the
// first's unique email row and then reads it, where serializable would fail
// it with a serialization error. A caller's own transaction keeps its level.
const ownTransaction = { isolationLevel: "read committed" } as const;

/**
 * Returns the account for an email address, creating it in both tables when
 * it does not exist. Also adds a missing public."user" row for an existing
 * login account.
 */
export const getOrCreateUser = wrapCommand(
  "auth.getOrCreateUser",
  withZod(
    z.object({
      email: emailSchema,
      displayName: z.string().optional(),
    }),
    z.object({ id: uuidSchema }),
    async ({ email, displayName }) =>
      withTransaction(async () => {
        const query = useQuery();

        const inserted = await query
          .insert(s.betterAuthUser)
          .values({
            email,
            name: resolveName(email, displayName),
            // Whoever creates an account for an address (an invitation, a
            // bulk import) vouches for it; logging in with a code proves it.
            emailVerified: true,
          })
          .onConflictDoNothing({ target: s.betterAuthUser.email })
          .returning({ id: s.betterAuthUser.id })
          .then(possibleSingleRow);

        const id =
          inserted?.id ??
          (
            await query
              .select({ id: s.betterAuthUser.id })
              .from(s.betterAuthUser)
              .where(eq(s.betterAuthUser.email, email))
              .then(singleRow)
          ).id;

        await query
          .insert(s.user)
          .values({ authUserId: id, email, displayName })
          .onConflictDoNothing({ target: s.user.authUserId });

        return { id };
      }, ownTransaction),
  ),
);

/** Changes the address an account logs in with, in both tables. */
export const updateUserEmail = wrapCommand(
  "auth.updateUserEmail",
  withZod(
    z.object({
      userId: uuidSchema,
      email: emailSchema,
    }),
    z.void(),
    async ({ userId, email }) =>
      withTransaction(async () => {
        const query = useQuery();

        const updated = await query
          .update(s.betterAuthUser)
          .set({ email, updatedAt: new Date() })
          .where(eq(s.betterAuthUser.id, userId))
          .returning({ id: s.betterAuthUser.id })
          .then(possibleSingleRow);

        if (!updated) {
          throw new Error(`No account with id ${userId}`);
        }

        await query
          .update(s.user)
          .set({ email })
          .where(eq(s.user.authUserId, userId));
      }, ownTransaction),
  ),
);

/** The login account for an email address, or `undefined`. */
export const findUserByEmail = wrapQuery(
  "auth.findUserByEmail",
  withZod(
    emailSchema,
    z
      .object({
        id: uuidSchema,
        email: z.string(),
        name: z.string(),
      })
      .optional(),
    async (email) =>
      useQuery()
        .select({
          id: s.betterAuthUser.id,
          email: s.betterAuthUser.email,
          name: s.betterAuthUser.name,
        })
        .from(s.betterAuthUser)
        .where(eq(s.betterAuthUser.email, email))
        .then(possibleSingleRow),
  ),
);
