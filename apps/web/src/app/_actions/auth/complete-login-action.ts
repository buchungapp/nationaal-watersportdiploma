"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { safeNextPath } from "~/lib/auth/next-path";
import { getUserOrThrow } from "~/lib/nwd";
import { getProfileRedirectPath } from "~/lib/profile-redirect";
import { actionClientWithMeta } from "../safe-action";

// Called by the code form once Better Auth has set the session cookie: sends
// the user to `next` when it is a path on this site, otherwise to the landing
// page for their persons.
export const completeLoginAction = actionClientWithMeta
  .inputSchema(z.object({ next: z.string().optional() }))
  .metadata({
    name: "auth.complete-login",
  })
  .action(async ({ parsedInput: { next } }) => {
    const target = safeNextPath(next);
    if (target) {
      redirect(target);
    }

    const user = await getUserOrThrow();

    redirect(getProfileRedirectPath(user.persons));
  });
