// Connections between an app and a location (docs/designs/public-api-and-
// oauth-provider.md, C1). A connection is per location and survives the user
// who approved it; Better Auth's consent is per user and carries the
// connection id as its reference.

import { schema as s } from "@nawadi/db";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import { useQuery, withTransaction } from "../../contexts/index.ts";
import {
  possibleSingleRow,
  singleRow,
  withZod,
  wrapCommand,
  wrapQuery,
} from "../../utils/index.ts";
import { isSubset, scopesSchema } from "./shared.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `last_used_at` is written at most once a minute per connection. */
const TOUCH_INTERVAL = sql`interval '1 minute'`;

const connectionColumns = {
  id: s.apiConnection.id,
  appId: s.apiConnection.appId,
  locationId: s.apiConnection.locationId,
  scopes: s.apiConnection.scopes,
  connectedByUserId: s.apiConnection.connectedByUserId,
  connectedByName: s.apiConnection.connectedByName,
  connectedAt: s.apiConnection.connectedAt,
  lastUsedAt: s.apiConnection.lastUsedAt,
  revokedAt: s.apiConnection.revokedAt,
};

/**
 * Called when a location admin approves an app. Returns the live connection
 * for this app and location with its scopes replaced, or creates one. The
 * person who connected first stays recorded. Connecting again after a
 * disconnect creates a new connection with a new id.
 *
 * The caller has checked that `userId` is a location admin of `locationId`.
 */
export const approve = wrapCommand(
  "api.connection.approve",
  withZod(
    z.object({
      appId: z.string().uuid(),
      locationId: z.string().uuid(),
      scopes: scopesSchema,
      userId: z.string().uuid(),
      displayName: z.string().trim().min(1),
    }),
    async (input) => {
      const query = useQuery();

      const app = await query
        .select({
          maxScopes: s.apiApp.maxScopes,
          suspendedAt: s.apiApp.suspendedAt,
        })
        .from(s.apiApp)
        .where(and(eq(s.apiApp.id, input.appId), isNull(s.apiApp.deletedAt)))
        .then(possibleSingleRow);
      if (!app || app.suspendedAt) {
        throw new Error("The app cannot be connected");
      }
      if (!isSubset(input.scopes, app.maxScopes)) {
        throw new Error("The app asks for more than its ceiling");
      }

      // One statement, so two approvals at once cannot create two live
      // connections: the partial unique index decides. Outside a
      // transaction the second reuses the first's connection. Inside a
      // serializable one, as the connect page's approval runs, the second
      // fails with a serialization error instead; approving again reuses
      // the connection.
      return query
        .insert(s.apiConnection)
        .values({
          appId: input.appId,
          locationId: input.locationId,
          scopes: input.scopes,
          connectedByUserId: input.userId,
          connectedByName: input.displayName,
        })
        .onConflictDoUpdate({
          target: [s.apiConnection.appId, s.apiConnection.locationId],
          targetWhere: isNull(s.apiConnection.revokedAt),
          set: { scopes: sql`excluded.scopes`, updatedAt: sql`now()` },
        })
        .returning(connectionColumns)
        .then(singleRow);
    },
  ),
);

/**
 * Disconnects. The connection must belong to `locationId`; any current admin
 * of that location may do this, whoever connected. Takes effect on the next
 * API request. Better Auth's consents for the connection are removed in the
 * same transaction, so an authorization code issued for it can no longer be
 * exchanged, and a failure leaves the connection live rather than half
 * revoked. Disconnecting an already disconnected connection changes nothing
 * and returns it, so a retry succeeds.
 */
export const revoke = wrapCommand(
  "api.connection.revoke",
  withZod(
    z.object({
      id: z.string().uuid(),
      locationId: z.string().uuid(),
      userId: z.string().uuid(),
    }),
    async (input) =>
      // Inside a caller's transaction this joins it (withTransaction).
      withTransaction(async () => {
        const query = useQuery();
        const belongsHere = and(
          eq(s.apiConnection.id, input.id),
          eq(s.apiConnection.locationId, input.locationId),
        );
        const connection =
          (await query
            .update(s.apiConnection)
            .set({
              revokedAt: sql`now()`,
              revokedByUserId: input.userId,
              updatedAt: sql`now()`,
            })
            .where(and(belongsHere, isNull(s.apiConnection.revokedAt)))
            .returning(connectionColumns)
            .then(possibleSingleRow)) ??
          (await query
            .select(connectionColumns)
            .from(s.apiConnection)
            .where(belongsHere)
            .then(possibleSingleRow));
        if (!connection) {
          throw new Error("No connection with this id at this location");
        }

        await query
          .delete(s.betterAuthOauthConsent)
          .where(eq(s.betterAuthOauthConsent.referenceId, connection.id));

        return connection;
      }),
  ),
);

/** The live connections of a location, for its settings page. */
export const listForLocation = wrapQuery(
  "api.connection.listForLocation",
  withZod(z.string().uuid(), async (locationId) =>
    useQuery()
      .select({
        ...connectionColumns,
        app: {
          id: s.apiApp.id,
          name: s.apiApp.name,
          suspendedAt: s.apiApp.suspendedAt,
        },
      })
      .from(s.apiConnection)
      .innerJoin(s.apiApp, eq(s.apiApp.id, s.apiConnection.appId))
      .where(
        and(
          eq(s.apiConnection.locationId, locationId),
          isNull(s.apiConnection.revokedAt),
          isNull(s.apiApp.deletedAt),
        ),
      )
      .orderBy(s.apiConnection.connectedAt),
  ),
);

/**
 * The one query the API runs per request: the connection named in the
 * `NWD-Connection` header, if it belongs to the app with this OAuth client
 * id. Returns the facts the API decides on, and `live`: the connection is not
 * revoked, the app is neither suspended nor deleted, and the location still
 * exists. Returns null for an unknown id or another app's connection. The
 * location's handle and name and `connectedAt` are what `GET /v1/connection`
 * shows.
 */
export const resolve = wrapQuery(
  "api.connection.resolve",
  withZod(
    z.object({ id: z.string(), oauthClientId: z.string() }),
    async ({ id, oauthClientId }) => {
      // The header is untrusted input; a malformed id is simply unknown.
      if (!UUID_PATTERN.test(id)) return null;

      const row = await useQuery()
        .select({
          id: s.apiConnection.id,
          locationId: s.apiConnection.locationId,
          scopes: s.apiConnection.scopes,
          // UTC with six fractional digits, the API's timestamp format.
          connectedAt: sql<string>`to_char(${s.apiConnection.connectedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
          revokedAt: s.apiConnection.revokedAt,
          location: {
            id: s.location.id,
            handle: s.location.handle,
            name: s.location.name,
          },
          app: {
            id: s.apiApp.id,
            name: s.apiApp.name,
            maxScopes: s.apiApp.maxScopes,
            suspendedAt: s.apiApp.suspendedAt,
            deletedAt: s.apiApp.deletedAt,
          },
          locationDeletedAt: s.location.deletedAt,
        })
        .from(s.apiConnection)
        .innerJoin(s.apiApp, eq(s.apiApp.id, s.apiConnection.appId))
        .innerJoin(s.location, eq(s.location.id, s.apiConnection.locationId))
        .where(
          and(
            eq(s.apiConnection.id, id),
            eq(s.apiApp.oauthClientId, oauthClientId),
          ),
        )
        .then(possibleSingleRow);
      if (!row) return null;

      const { locationDeletedAt, ...connection } = row;
      const locationExists = locationDeletedAt === null;
      return {
        ...connection,
        locationExists,
        live:
          connection.revokedAt === null &&
          connection.app.suspendedAt === null &&
          connection.app.deletedAt === null &&
          locationExists,
      };
    },
  ),
);

/** Records use, at most once a minute per connection. */
export const touch = wrapCommand(
  "api.connection.touch",
  withZod(z.string().uuid(), async (id) => {
    await useQuery()
      .update(s.apiConnection)
      .set({ lastUsedAt: sql`now()` })
      .where(
        and(
          eq(s.apiConnection.id, id),
          or(
            isNull(s.apiConnection.lastUsedAt),
            sql`${s.apiConnection.lastUsedAt} < now() - ${TOUCH_INTERVAL}`,
          ),
        ),
      );
  }),
);
