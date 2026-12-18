import { errorLogFields, isDatabaseError } from "@nawadi/core";
import { after } from "next/server";
import { createSafeActionClient } from "next-safe-action";
import { z } from "zod";
import { getUserOrThrow } from "~/lib/nwd";
import posthog from "~/lib/posthog";
import {
  requireFinancialReportViewer,
  requireSystemAdmin,
} from "~/lib/staff-access";
import { DEFAULT_SERVER_ERROR_MESSAGE } from "./utils";

export const actionClientWithMeta = createSafeActionClient({
  defineMetadataSchema() {
    return z.object({
      name: z.string(),
    });
  },
  // Defined after `defineMetadataSchema`: the metadata type is inferred from
  // that, and reading `metadata` here first would fix it as undefined.
  //
  // A thrown error's message is shown to the user: actions throw Dutch
  // messages for that on purpose. Not a database error's (also inside a
  // CoreError): it carries the failed SQL and its values. The browser gets
  // the generic message and the log the error's class and code.
  handleServerError(e, { metadata }) {
    if (isDatabaseError(e)) {
      console.error("[server action] database error", {
        action: metadata?.name,
        ...errorLogFields(e),
      });
      return DEFAULT_SERVER_ERROR_MESSAGE;
    }

    if (e instanceof Error) {
      return e.message;
    }

    return DEFAULT_SERVER_ERROR_MESSAGE;
  },
}).use(async ({ next, metadata }) => {
  after(async () => {
    try {
      const user = await getUserOrThrow();
      const impersonation = user._impersonation;

      posthog.capture({
        distinctId: user.authUserId,
        event: "action-executed",
        properties: {
          action: metadata.name,
          impersonating: impersonation?.isImpersonating ?? false,
          originalUserId: impersonation?.originalUserId,
          impersonatedUserId: impersonation?.impersonatedUserId,
        },
      });

      await posthog.shutdown();
    } catch (error) {
      console.error("Failed to capture action execution", error);
    }
  });

  return next();
});

// For every action used by the /secretariaat pages. A server action can be
// posted to from any path, so the proxy's path check does not cover it; this
// middleware runs before input validation and refuses anyone who is not a
// system admin. The checked user is passed on as `ctx.user`.
export const systemAdminActionClient = actionClientWithMeta.use(
  async ({ next }) => {
    const user = await requireSystemAdmin();
    return next({ ctx: { user } });
  },
);

// For every action used by the /penningmeester pages: the treasurer or a
// system admin.
export const financialReportActionClient = actionClientWithMeta.use(
  async ({ next }) => {
    const user = await requireFinancialReportViewer();
    return next({ ctx: { user } });
  },
);
