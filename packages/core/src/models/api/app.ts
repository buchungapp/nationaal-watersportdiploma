// Apps that may call the public API (docs/designs/public-api-and-oauth-
// provider.md, C1). Every write changes `api_app` and the Better Auth client
// together, in one transaction, through the library's admin functions with
// the staff member's session: the library's `clientPrivileges` refuses
// anyone who is not a system admin, or who is impersonating.

import { AUDIENCE } from "@nawadi/api-contract";
import { schema as s } from "@nawadi/db";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { CLIENT_AUTH_METHOD } from "../../auth/oauth-provider.ts";
import { getBetterAuth } from "../../auth/runtime.ts";
import { useQuery, withTransaction } from "../../contexts/index.ts";
import {
  possibleSingleRow,
  singleRow,
  withZod,
  wrapCommand,
  wrapQuery,
} from "../../utils/index.ts";
import { requireOAuthProvider, scopesSchema } from "./shared.ts";

/**
 * A redirect address must match exactly at the authorize endpoint, so it is
 * stored as given: https, or http://localhost outside production for a
 * partner's development setup. No fragment and no credentials (RFC 6749
 * §3.1.2), and no `error` parameter.
 */
const redirectUriSchema = z
  .string()
  .trim()
  .refine((value) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    if (url.hash || url.username || url.password) return false;
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" &&
      url.hostname === "localhost" &&
      process.env.NODE_ENV !== "production"
    );
  }, "Redirect address must be https (or http://localhost outside production)")
  // The code is delivered as a query parameter next to the address's own,
  // and a redirect that carries `error` is a refusal (RFC 6749 §4.1.2.1), so
  // the connect page could never send the app its code.
  .refine(
    (value) =>
      !URL.canParse(value) || !new URL(value).searchParams.has("error"),
    "Redirect address cannot carry an error parameter",
  );

const appColumns = {
  id: s.apiApp.id,
  name: s.apiApp.name,
  ownerType: s.apiApp.ownerType,
  vendorName: s.apiApp.vendorName,
  contactEmail: s.apiApp.contactEmail,
  oauthClientId: s.apiApp.oauthClientId,
  maxScopes: s.apiApp.maxScopes,
  suspendedAt: s.apiApp.suspendedAt,
  createdAt: s.apiApp.createdAt,
  updatedAt: s.apiApp.updatedAt,
};

async function findLiveApp(id: string) {
  const app = await useQuery()
    .select(appColumns)
    .from(s.apiApp)
    .where(and(eq(s.apiApp.id, id), isNull(s.apiApp.deletedAt)))
    .then(possibleSingleRow);
  if (!app) throw new Error("App not found");
  return app;
}

/**
 * Registers a vendor's app and its OAuth client. The client is confidential
 * (`client_secret_basic`), may use the authorization code grant with PKCE
 * (S256) to connect and the client credentials grant afterwards, never skips
 * consent, and may only ask for its ceiling. The secret is returned here and
 * never again.
 */
export const create = wrapCommand(
  "api.app.create",
  withZod(
    z.object({
      headers: z.instanceof(Headers),
      name: z.string().trim().min(1),
      vendorName: z.string().trim().min(1),
      contactEmail: z.string().trim().email(),
      redirectUris: z.array(redirectUriSchema).min(1),
      maxScopes: scopesSchema,
    }),
    async (input) => {
      requireOAuthProvider();
      return withTransaction(async () => {
        const client = await getBetterAuth().api.adminCreateOAuthClient({
          headers: input.headers,
          body: {
            client_name: input.name,
            contacts: [input.contactEmail],
            redirect_uris: input.redirectUris,
            scope: input.maxScopes.join(" "),
            client_credentials_scopes: input.maxScopes,
            grant_types: ["authorization_code", "client_credentials"],
            response_types: ["code"],
            token_endpoint_auth_method: CLIENT_AUTH_METHOD,
            application_type: "web",
            require_pkce: true,
            skip_consent: false,
            resources: [AUDIENCE],
          },
        });
        if (!client.client_secret) {
          throw new Error("The OAuth client was created without a secret");
        }

        const app = await useQuery()
          .insert(s.apiApp)
          .values({
            name: input.name,
            ownerType: "vendor",
            vendorName: input.vendorName,
            contactEmail: input.contactEmail,
            oauthClientId: client.client_id,
            maxScopes: input.maxScopes,
          })
          .returning(appColumns)
          .then(singleRow);

        return {
          app,
          clientId: client.client_id,
          clientSecret: client.client_secret,
        };
      });
    },
  ),
);

/**
 * Changes an app's details or ceiling. The client's `scopes` and
 * `clientCredentialsScopes` follow the ceiling, so they cannot drift.
 * Lowering the ceiling does not rewrite connections: the API intersects with
 * the current ceiling on every request.
 */
export const update = wrapCommand(
  "api.app.update",
  withZod(
    z.object({
      headers: z.instanceof(Headers),
      id: z.string().uuid(),
      name: z.string().trim().min(1).optional(),
      vendorName: z.string().trim().min(1).optional(),
      contactEmail: z.string().trim().email().optional(),
      redirectUris: z.array(redirectUriSchema).min(1).optional(),
      maxScopes: scopesSchema.optional(),
    }),
    async (input) => {
      requireOAuthProvider();
      return withTransaction(async () => {
        const app = await findLiveApp(input.id);

        // Only the fields being changed: the library spreads the update over
        // the stored client, so a key set to `undefined` would erase the
        // stored value (and without redirect addresses it refuses the update).
        await getBetterAuth().api.adminUpdateOAuthClient({
          headers: input.headers,
          body: {
            client_id: app.oauthClientId,
            update: {
              ...(input.name !== undefined && { client_name: input.name }),
              ...(input.contactEmail !== undefined && {
                contacts: [input.contactEmail],
              }),
              ...(input.redirectUris !== undefined && {
                redirect_uris: input.redirectUris,
              }),
              ...(input.maxScopes !== undefined && {
                scope: input.maxScopes.join(" "),
                client_credentials_scopes: input.maxScopes,
              }),
            },
          },
        });

        return useQuery()
          .update(s.apiApp)
          .set({
            name: input.name,
            vendorName: input.vendorName,
            contactEmail: input.contactEmail,
            maxScopes: input.maxScopes,
            updatedAt: sql`now()`,
          })
          .where(eq(s.apiApp.id, app.id))
          .returning(appColumns)
          .then(singleRow);
      });
    },
  ),
);

async function setSuspended(headers: Headers, id: string, suspended: boolean) {
  requireOAuthProvider();
  return withTransaction(async () => {
    const app = await findLiveApp(id);

    // A disabled client gets no new tokens. Tokens already issued stay
    // valid until they expire; the API checks `suspended_at` on every
    // request.
    await getBetterAuth().api.adminUpdateOAuthClient({
      headers,
      body: { client_id: app.oauthClientId, update: { disabled: suspended } },
    });

    return useQuery()
      .update(s.apiApp)
      .set({
        suspendedAt: suspended ? sql`now()` : null,
        updatedAt: sql`now()`,
      })
      .where(eq(s.apiApp.id, app.id))
      .returning(appColumns)
      .then(singleRow);
  });
}

/** Refuses the app everywhere: no new tokens, and no API requests. */
export const suspend = wrapCommand(
  "api.app.suspend",
  withZod(
    z.object({ headers: z.instanceof(Headers), id: z.string().uuid() }),
    async ({ headers, id }) => setSuspended(headers, id, true),
  ),
);

/** Lifts a suspension. Unexpired tokens work again. */
export const resume = wrapCommand(
  "api.app.resume",
  withZod(
    z.object({ headers: z.instanceof(Headers), id: z.string().uuid() }),
    async ({ headers, id }) => setSuspended(headers, id, false),
  ),
);

/**
 * Replaces the app's secret. The old one stops working at once (one secret
 * per app, decision 16), so the moment is agreed with the partner. The new
 * secret is returned here and never again.
 */
export const rotateSecret = wrapCommand(
  "api.app.rotateSecret",
  withZod(
    z.object({ headers: z.instanceof(Headers), id: z.string().uuid() }),
    async ({ headers, id }) => {
      requireOAuthProvider();
      return withTransaction(async () => {
        const app = await findLiveApp(id);
        const client = await getBetterAuth().api.rotateClientSecret({
          headers,
          body: { client_id: app.oauthClientId },
        });
        if (!client.client_secret) {
          throw new Error("The OAuth client returned no secret");
        }
        await useQuery()
          .update(s.apiApp)
          .set({ updatedAt: sql`now()` })
          .where(eq(s.apiApp.id, app.id));

        return {
          clientId: app.oauthClientId,
          clientSecret: client.client_secret,
        };
      });
    },
  ),
);

/** Every app with its number of live connections, for the staff page. */
export const list = wrapQuery("api.app.list", async () => {
  const query = useQuery();
  const liveConnections = query
    .select({ appId: s.apiConnection.appId, count: count().as("count") })
    .from(s.apiConnection)
    .where(isNull(s.apiConnection.revokedAt))
    .groupBy(s.apiConnection.appId)
    .as("live_connections");

  const rows = await query
    .select({
      ...appColumns,
      redirectUris: s.betterAuthOauthClient.redirectUris,
      liveConnections: sql<number>`coalesce(${liveConnections.count}, 0)::int`,
    })
    .from(s.apiApp)
    .innerJoin(
      s.betterAuthOauthClient,
      eq(s.betterAuthOauthClient.clientId, s.apiApp.oauthClientId),
    )
    .leftJoin(liveConnections, eq(liveConnections.appId, s.apiApp.id))
    .where(isNull(s.apiApp.deletedAt))
    .orderBy(s.apiApp.name);

  return rows;
});

/** The app for an OAuth client id, if it exists and is not deleted. */
export const byClientId = wrapQuery(
  "api.app.byClientId",
  async (oauthClientId: string) =>
    (await useQuery()
      .select(appColumns)
      .from(s.apiApp)
      .where(
        and(
          eq(s.apiApp.oauthClientId, oauthClientId),
          isNull(s.apiApp.deletedAt),
        ),
      )
      .then(possibleSingleRow)) ?? null,
);
