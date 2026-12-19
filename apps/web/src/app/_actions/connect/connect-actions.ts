"use server";

import { CONNECT_PAGE_PATH_MAX_LENGTH } from "@nawadi/api-contract";
import { redirect } from "next/navigation";
import { z } from "zod";
import { approveConnection, denyConnection } from "~/lib/api-connect";
import { actionClientWithMeta } from "../safe-action";

// The two buttons of the connect page, /koppelen (docs/designs/public-api-
// and-oauth-provider.md, C2). Next.js refuses server actions posted from
// another origin, which covers cross-site request forgery.
//
// The only user input is the chosen location. The signed query is passed
// back as it arrived and is verified again on the server; the client id,
// scopes and redirect address are read from it there, so any other field in
// the request (`client_id`, `scope`, ...) is dropped by the schema and never
// used.

/**
 * The signed query is part of the connect page's address, so it is never
 * longer than that address's limit, which the OAuth provider enforces when
 * the authorization starts.
 */
const oauthQuerySchema = z.string().min(1).max(CONNECT_PAGE_PATH_MAX_LENGTH);

export const approveConnectAction = actionClientWithMeta
  .metadata({ name: "connect.approve" })
  .inputSchema(
    z.object({
      oauthQuery: oauthQuerySchema,
      locationId: z.string().uuid(),
    }),
  )
  .action(async ({ parsedInput }) => {
    const url = await approveConnection({
      oauthQuery: parsedInput.oauthQuery,
      locationId: parsedInput.locationId,
    });
    redirect(url);
  });

export const denyConnectAction = actionClientWithMeta
  .metadata({ name: "connect.deny" })
  .inputSchema(z.object({ oauthQuery: oauthQuerySchema }))
  .action(async ({ parsedInput }) => {
    const url = await denyConnection({ oauthQuery: parsedInput.oauthQuery });
    redirect(url);
  });
