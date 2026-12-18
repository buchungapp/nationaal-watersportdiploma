// cspell:ignore dpop
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  betterAuthSchema,
  betterAuthSession,
  betterAuthUser,
} from "./better-auth.ts";

// Tables owned by Better Auth's `jwt()` and `@better-auth/oauth-provider`
// plugins (docs/designs/public-api-and-oauth-provider.md, C1).
//
// - Columns follow the plugins' own schema on 1.8.0-beta.11
//   (`schema` in @better-auth/oauth-provider and better-auth/plugins/jwt).
//   The drizzle adapter reads them through the property names below; an
//   upgrade that adds a field needs a migration before it ships.
// - Ids are uuids, like the rest of `better_auth` (`generateId: "uuid"`).
//   `oauth_client_assertion.id` is the exception: the plugin writes a digest
//   of the assertion's `jti` there.
// - Foreign keys use the plugin's declared `onDelete`; where it declares none,
//   rows that only make sense with their client or user go with them
//   (`cascade`), so deleting a user removes their consents and tokens.
// - Row-level security is enabled without policies (see the migration), as
//   for the other `better_auth` tables.

const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" });
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true, mode: "date" });

export const betterAuthJwks = betterAuthSchema.table(
  "jwks",
  {
    id: uuid("id").default(sql`extensions.uuid_generate_v4()`).notNull(),
    publicKey: text("public_key").notNull(),
    privateKey: text("private_key").notNull(),
    createdAt: createdAt().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
    alg: text("alg"),
    crv: text("crv"),
  },
  (table) => [primaryKey({ columns: [table.id] })],
);

export const betterAuthOauthClient = betterAuthSchema.table(
  "oauth_client",
  {
    id: uuid("id").default(sql`extensions.uuid_generate_v4()`).notNull(),
    // A constraint, not an index, so the foreign keys to it can be created
    // in the same migration.
    clientId: text("client_id")
      .notNull()
      .unique("better_auth_oauth_client_client_id_key"),
    clientSecret: text("client_secret"),
    clientDiscoveryId: text("client_discovery_id"),
    disabled: boolean("disabled").default(false),
    skipConsent: boolean("skip_consent"),
    enableEndSession: boolean("enable_end_session"),
    subjectType: text("subject_type"),
    sectorIdentifier: text("sector_identifier"),
    scopes: text("scopes").array(),
    clientCredentialsScopes: text("client_credentials_scopes")
      .array()
      .default(sql`'{}'::text[]`),
    userId: uuid("user_id").references(() => betterAuthUser.id, {
      onDelete: "cascade",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: text("contacts").array(),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: text("redirect_uris").array().notNull(),
    postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: boolean(
      "backchannel_logout_session_required",
    ),
    frontchannelLogoutUri: text("frontchannel_logout_uri"),
    frontchannelLogoutSessionRequired: boolean(
      "frontchannel_logout_session_required",
    ),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: text("grant_types").array(),
    responseTypes: text("response_types").array(),
    requirePKCE: boolean("require_pkce"),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
    requirePushedAuthorizationRequests: boolean(
      "require_pushed_authorization_requests",
    ).default(false),
    referenceId: text("reference_id"),
    metadata: jsonb("metadata"),
  },
  (table) => [
    primaryKey({ columns: [table.id] }),
    index("better_auth_oauth_client_user_id_idx").on(table.userId),
  ],
);

export const betterAuthOauthResource = betterAuthSchema.table(
  "oauth_resource",
  {
    id: uuid("id").default(sql`extensions.uuid_generate_v4()`).notNull(),
    // A constraint for the same reason as `oauth_client.client_id`.
    identifier: text("identifier")
      .notNull()
      .unique("better_auth_oauth_resource_identifier_key"),
    name: text("name").notNull(),
    accessTokenTtl: integer("access_token_ttl"),
    refreshTokenTtl: integer("refresh_token_ttl"),
    accessTokenFormat: text("access_token_format"),
    signingAlgorithm: text("signing_algorithm"),
    signingKeyId: text("signing_key_id"),
    allowedScopes: text("allowed_scopes").array(),
    customClaims: jsonb("custom_claims"),
    dpopBoundAccessTokensRequired: boolean(
      "dpop_bound_access_tokens_required",
    ).default(false),
    disabled: boolean("disabled").default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    policyVersion: integer("policy_version").default(1),
    metadata: jsonb("metadata"),
  },
  (table) => [primaryKey({ columns: [table.id] })],
);

export const betterAuthOauthClientResource = betterAuthSchema.table(
  "oauth_client_resource",
  {
    id: uuid("id").default(sql`extensions.uuid_generate_v4()`).notNull(),
    clientId: text("client_id")
      .notNull()
      .references(() => betterAuthOauthClient.clientId, {
        onDelete: "cascade",
      }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => betterAuthOauthResource.identifier, {
        onDelete: "cascade",
      }),
    metadata: jsonb("metadata"),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.id] }),
    // The plugin relies on one row per pair (`enforcePerClientResources`).
    uniqueIndex("better_auth_oauth_client_resource_pair_idx").on(
      table.clientId,
      table.resourceId,
    ),
    index("better_auth_oauth_client_resource_resource_id_idx").on(
      table.resourceId,
    ),
  ],
);

export const betterAuthOauthRefreshToken = betterAuthSchema.table(
  "oauth_refresh_token",
  {
    id: uuid("id").default(sql`extensions.uuid_generate_v4()`).notNull(),
    token: text("token").notNull(),
    clientId: text("client_id")
      .notNull()
      .references(() => betterAuthOauthClient.clientId, {
        onDelete: "cascade",
      }),
    sessionId: uuid("session_id").references(() => betterAuthSession.id, {
      onDelete: "set null",
    }),
    userId: uuid("user_id")
      .notNull()
      .references(() => betterAuthUser.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    grantId: text("grant_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    createdAt: createdAt().notNull(),
    revoked: timestamp("revoked", { withTimezone: true, mode: "date" }),
    rotatedAt: timestamp("rotated_at", { withTimezone: true, mode: "date" }),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: timestamp("rotation_replay_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    authTime: timestamp("auth_time", { withTimezone: true, mode: "date" }),
    acr: text("acr"),
    amr: text("amr").array(),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.id] }),
    uniqueIndex("better_auth_oauth_refresh_token_token_idx").on(table.token),
    index("better_auth_oauth_refresh_token_client_id_idx").on(table.clientId),
    index("better_auth_oauth_refresh_token_session_id_idx").on(table.sessionId),
    index("better_auth_oauth_refresh_token_user_id_idx").on(table.userId),
    index("better_auth_oauth_refresh_token_authorization_code_id_idx").on(
      table.authorizationCodeId,
    ),
  ],
);

export const betterAuthOauthAccessToken = betterAuthSchema.table(
  "oauth_access_token",
  {
    id: uuid("id").default(sql`extensions.uuid_generate_v4()`).notNull(),
    token: text("token"),
    clientId: text("client_id")
      .notNull()
      .references(() => betterAuthOauthClient.clientId, {
        onDelete: "cascade",
      }),
    sessionId: uuid("session_id").references(() => betterAuthSession.id, {
      onDelete: "set null",
    }),
    userId: uuid("user_id").references(() => betterAuthUser.id, {
      onDelete: "cascade",
    }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    refreshId: uuid("refresh_id").references(
      () => betterAuthOauthRefreshToken.id,
      { onDelete: "cascade" },
    ),
    grantId: text("grant_id"),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    createdAt: createdAt().notNull(),
    revoked: timestamp("revoked", { withTimezone: true, mode: "date" }),
    confirmation: jsonb("confirmation"),
    act: jsonb("act"),
    accessTokenClaims: jsonb("access_token_claims"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.id] }),
    uniqueIndex("better_auth_oauth_access_token_token_idx").on(table.token),
    index("better_auth_oauth_access_token_client_id_idx").on(table.clientId),
    index("better_auth_oauth_access_token_session_id_idx").on(table.sessionId),
    index("better_auth_oauth_access_token_user_id_idx").on(table.userId),
    index("better_auth_oauth_access_token_authorization_code_id_idx").on(
      table.authorizationCodeId,
    ),
    index("better_auth_oauth_access_token_refresh_id_idx").on(table.refreshId),
    index("better_auth_oauth_access_token_grant_id_idx").on(table.grantId),
  ],
);

export const betterAuthOauthConsent = betterAuthSchema.table(
  "oauth_consent",
  {
    id: uuid("id").default(sql`extensions.uuid_generate_v4()`).notNull(),
    clientId: text("client_id")
      .notNull()
      .references(() => betterAuthOauthClient.clientId, {
        onDelete: "cascade",
      }),
    userId: uuid("user_id").references(() => betterAuthUser.id, {
      onDelete: "cascade",
    }),
    // The id of the `api_connection` the consent was given for.
    referenceId: text("reference_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    scopes: text("scopes").array().notNull(),
    createdAt: createdAt().notNull(),
    updatedAt: updatedAt().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.id] }),
    index("better_auth_oauth_consent_client_id_idx").on(table.clientId),
    index("better_auth_oauth_consent_user_id_idx").on(table.userId),
    index("better_auth_oauth_consent_reference_id_idx").on(table.referenceId),
  ],
);

export const betterAuthOauthClientAssertion = betterAuthSchema.table(
  "oauth_client_assertion",
  {
    id: text("id").notNull(),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.id] })],
);
