import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps } from "../utils/sql.ts";
import { betterAuthOauthClient } from "./better-auth-oauth.ts";
import { location } from "./location.ts";
import { user } from "./user.ts";

// Apps that call the public API, and their connections to locations
// (docs/designs/public-api-and-oauth-provider.md, C1). These tables are the
// source of truth; Better Auth's `oauth_client` only holds the credential.

/**
 * Every scope an app can hold. Mirrors `SCOPE_NAMES` in
 * `@nawadi/api-contract`; adding a scope is a one-line migration of the two
 * check constraints below.
 */
const knownScopes = sql`ARRAY['certificates:read', 'certificate_holders:read']::text[]`;

export const apiAppOwnerType = pgEnum("api_app_owner_type", [
  // An outside software vendor, registered by NWD staff.
  "vendor",
  // A location's own app. Not used yet: the column exists from day one (#505).
  "location",
]);

export const apiApp = pgTable(
  "api_app",
  {
    id: uuid("id")
      .default(sql`extensions.uuid_generate_v4()`)
      .primaryKey()
      .notNull(),
    name: text("name").notNull(),
    ownerType: apiAppOwnerType("owner_type").notNull(),
    ownerLocationId: uuid("owner_location_id").references(() => location.id),
    vendorName: text("vendor_name"),
    contactEmail: text("contact_email"),
    // No cascade: an app cannot outlive or lose its credential record.
    oauthClientId: text("oauth_client_id")
      .notNull()
      .references(() => betterAuthOauthClient.clientId),
    // The ceiling NWD approved. A connection approved or a token issued
    // before it was lowered can hold more; the API intersects with the
    // current ceiling on every request.
    maxScopes: text("max_scopes").array().notNull(),
    // Set means refused everywhere: no new tokens, no API requests.
    suspendedAt: timestamp("suspended_at", {
      mode: "string",
      withTimezone: true,
    }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("api_app_oauth_client_id_idx").on(table.oauthClientId),
    check(
      "api_app_owner_check",
      sql`(${table.ownerType} = 'vendor' AND ${table.ownerLocationId} IS NULL AND ${table.vendorName} IS NOT NULL AND ${table.contactEmail} IS NOT NULL)
        OR (${table.ownerType} = 'location' AND ${table.ownerLocationId} IS NOT NULL)`,
    ),
    check(
      "api_app_max_scopes_check",
      sql`cardinality(${table.maxScopes}) > 0 AND ${table.maxScopes} <@ ${knownScopes}`,
    ),
  ],
);

export const apiConnection = pgTable(
  "api_connection",
  {
    // The connection id the app sends in the `NWD-Connection` header.
    id: uuid("id")
      .default(sql`extensions.uuid_generate_v4()`)
      .primaryKey()
      .notNull(),
    appId: uuid("app_id")
      .notNull()
      .references(() => apiApp.id),
    locationId: uuid("location_id")
      .notNull()
      .references(() => location.id),
    // Approved by a location admin; a subset of the app's ceiling at that
    // moment. The API intersects with the current ceiling on every request.
    scopes: text("scopes").array().notNull(),
    // Deleting the account must not remove the connection. No reference to
    // `person`: persons are deleted by merges, so the name is kept instead.
    connectedByUserId: uuid("connected_by_user_id").references(
      () => user.authUserId,
      { onDelete: "set null" },
    ),
    connectedByName: text("connected_by_name").notNull(),
    connectedAt: timestamp("connected_at", {
      mode: "string",
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),
    // Written at most once a minute per connection.
    lastUsedAt: timestamp("last_used_at", {
      mode: "string",
      withTimezone: true,
    }),
    revokedAt: timestamp("revoked_at", {
      mode: "string",
      withTimezone: true,
    }),
    revokedByUserId: uuid("revoked_by_user_id").references(
      () => user.authUserId,
      { onDelete: "set null" },
    ),
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
  },
  (table) => [
    // At most one live connection per app and location. Connecting again
    // reuses it; connecting after a disconnect creates a new one.
    uniqueIndex("api_connection_live_app_location_idx")
      .on(table.appId, table.locationId)
      .where(sql`${table.revokedAt} IS NULL`),
    index("api_connection_location_id_idx").on(table.locationId),
    check(
      "api_connection_scopes_check",
      sql`cardinality(${table.scopes}) > 0 AND ${table.scopes} <@ ${knownScopes}`,
    ),
  ],
);
