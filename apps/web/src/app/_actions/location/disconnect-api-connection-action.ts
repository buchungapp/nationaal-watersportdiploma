"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { revokeApiConnection } from "~/lib/nwd";
import { actionClientWithMeta } from "../safe-action";

// The one message this action shows; nothing from core reaches the browser.
// Not exported: a "use server" module exports actions only.
const DISCONNECT_FAILED_MESSAGE =
  "Het verbreken van de koppeling is niet gelukt. Ververs de pagina en probeer het opnieuw.";

const disconnectApiConnectionArgsSchema: [locationId: z.ZodString] = [
  z.string().uuid(),
];

// "Verbreken" in the location settings (docs/designs/public-api-and-oauth-
// provider.md, C2). The location_admin check is in `revokeApiConnection`,
// like the other settings actions; it passes the location to
// `Connection.revoke`, so a connection of another location is refused.
export const disconnectApiConnectionAction = actionClientWithMeta
  .metadata({ name: "disconnect-api-connection" })
  .inputSchema(z.object({ connectionId: z.string().uuid() }))
  .bindArgsSchemas(disconnectApiConnectionArgsSchema)
  .action(
    async ({
      parsedInput: { connectionId },
      bindArgsParsedInputs: [locationId],
    }) => {
      try {
        await revokeApiConnection(locationId, connectionId);
      } catch (error) {
        // A redirect to the login must still happen.
        unstable_rethrow(error);
        console.error(
          "[instellingen] disconnect failed:",
          error instanceof Error ? error.name : typeof error,
        );
        throw new Error(DISCONNECT_FAILED_MESSAGE);
      }

      revalidatePath("/locatie/[location]/instellingen", "page");
    },
  );
