CREATE TYPE "public"."api_app_owner_type" AS ENUM('vendor', 'location');
CREATE TABLE "api_app" (
	"id" uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4() NOT NULL,
	"name" text NOT NULL,
	"owner_type" "api_app_owner_type" NOT NULL,
	"owner_location_id" uuid,
	"vendor_name" text,
	"contact_email" text,
	"oauth_client_id" text NOT NULL,
	"max_scopes" text[] NOT NULL,
	"suspended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "api_app_owner_check" CHECK (("api_app"."owner_type" = 'vendor' AND "api_app"."owner_location_id" IS NULL AND "api_app"."vendor_name" IS NOT NULL AND "api_app"."contact_email" IS NOT NULL)
        OR ("api_app"."owner_type" = 'location' AND "api_app"."owner_location_id" IS NOT NULL)),
	CONSTRAINT "api_app_max_scopes_check" CHECK (cardinality("api_app"."max_scopes") > 0 AND "api_app"."max_scopes" <@ ARRAY['certificates:read', 'certificate_holders:read']::text[])
);

CREATE TABLE "api_connection" (
	"id" uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4() NOT NULL,
	"app_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"scopes" text[] NOT NULL,
	"connected_by_user_id" uuid,
	"connected_by_name" text NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_connection_scopes_check" CHECK (cardinality("api_connection"."scopes") > 0 AND "api_connection"."scopes" <@ ARRAY['certificates:read', 'certificate_holders:read']::text[])
);

CREATE TABLE "better_auth"."jwks" (
	"id" uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
	"public_key" text NOT NULL,
	"private_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"alg" text,
	"crv" text,
	CONSTRAINT "jwks_id_pk" PRIMARY KEY("id")
);

CREATE TABLE "better_auth"."oauth_access_token" (
	"id" uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
	"token" text,
	"client_id" text NOT NULL,
	"session_id" uuid,
	"user_id" uuid,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"refresh_id" uuid,
	"grant_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"revoked" timestamp with time zone,
	"confirmation" jsonb,
	"act" jsonb,
	"access_token_claims" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "oauth_access_token_id_pk" PRIMARY KEY("id")
);

CREATE TABLE "better_auth"."oauth_client" (
	"id" uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text,
	"client_discovery_id" text,
	"disabled" boolean DEFAULT false,
	"skip_consent" boolean,
	"enable_end_session" boolean,
	"subject_type" text,
	"sector_identifier" text,
	"scopes" text[],
	"client_credentials_scopes" text[] DEFAULT '{}'::text[],
	"user_id" uuid,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"name" text,
	"uri" text,
	"icon" text,
	"contacts" text[],
	"tos" text,
	"policy" text,
	"software_id" text,
	"software_version" text,
	"software_statement" text,
	"redirect_uris" text[] NOT NULL,
	"post_logout_redirect_uris" text[],
	"backchannel_logout_uri" text,
	"backchannel_logout_session_required" boolean,
	"frontchannel_logout_uri" text,
	"frontchannel_logout_session_required" boolean,
	"token_endpoint_auth_method" text,
	"application_type" text,
	"jwks" text,
	"jwks_uri" text,
	"grant_types" text[],
	"response_types" text[],
	"require_pkce" boolean,
	"dpop_bound_access_tokens" boolean DEFAULT false,
	"require_pushed_authorization_requests" boolean DEFAULT false,
	"reference_id" text,
	"metadata" jsonb,
	CONSTRAINT "oauth_client_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "better_auth_oauth_client_client_id_key" UNIQUE("client_id")
);

CREATE TABLE "better_auth"."oauth_client_assertion" (
	"id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "oauth_client_assertion_id_pk" PRIMARY KEY("id")
);

CREATE TABLE "better_auth"."oauth_client_resource" (
	"id" uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
	"client_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone,
	CONSTRAINT "oauth_client_resource_id_pk" PRIMARY KEY("id")
);

CREATE TABLE "better_auth"."oauth_consent" (
	"id" uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
	"client_id" text NOT NULL,
	"user_id" uuid,
	"reference_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "oauth_consent_id_pk" PRIMARY KEY("id")
);

CREATE TABLE "better_auth"."oauth_refresh_token" (
	"id" uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
	"token" text NOT NULL,
	"client_id" text NOT NULL,
	"session_id" uuid,
	"user_id" uuid NOT NULL,
	"reference_id" text,
	"authorization_code_id" text,
	"grant_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"revoked" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"rotation_replay_response" text,
	"rotation_replay_expires_at" timestamp with time zone,
	"auth_time" timestamp with time zone,
	"acr" text,
	"amr" text[],
	"confirmation" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "oauth_refresh_token_id_pk" PRIMARY KEY("id")
);

CREATE TABLE "better_auth"."oauth_resource" (
	"id" uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
	"identifier" text NOT NULL,
	"name" text NOT NULL,
	"access_token_ttl" integer,
	"refresh_token_ttl" integer,
	"access_token_format" text,
	"signing_algorithm" text,
	"signing_key_id" text,
	"allowed_scopes" text[],
	"custom_claims" jsonb,
	"dpop_bound_access_tokens_required" boolean DEFAULT false,
	"disabled" boolean DEFAULT false,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"policy_version" integer DEFAULT 1,
	"metadata" jsonb,
	CONSTRAINT "oauth_resource_id_pk" PRIMARY KEY("id"),
	CONSTRAINT "better_auth_oauth_resource_identifier_key" UNIQUE("identifier")
);

ALTER TABLE "api_app" ADD CONSTRAINT "api_app_owner_location_id_location_id_fk" FOREIGN KEY ("owner_location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "api_app" ADD CONSTRAINT "api_app_oauth_client_id_oauth_client_client_id_fk" FOREIGN KEY ("oauth_client_id") REFERENCES "better_auth"."oauth_client"("client_id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "api_connection" ADD CONSTRAINT "api_connection_app_id_api_app_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."api_app"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "api_connection" ADD CONSTRAINT "api_connection_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "api_connection" ADD CONSTRAINT "api_connection_connected_by_user_id_user_auth_user_id_fk" FOREIGN KEY ("connected_by_user_id") REFERENCES "public"."user"("auth_user_id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "api_connection" ADD CONSTRAINT "api_connection_revoked_by_user_id_user_auth_user_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."user"("auth_user_id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_access_token" ADD CONSTRAINT "oauth_access_token_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "better_auth"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_access_token" ADD CONSTRAINT "oauth_access_token_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "better_auth"."session"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_access_token" ADD CONSTRAINT "oauth_access_token_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "better_auth"."user"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_access_token" ADD CONSTRAINT "oauth_access_token_refresh_id_oauth_refresh_token_id_fk" FOREIGN KEY ("refresh_id") REFERENCES "better_auth"."oauth_refresh_token"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_client" ADD CONSTRAINT "oauth_client_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "better_auth"."user"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_client_resource" ADD CONSTRAINT "oauth_client_resource_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "better_auth"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_client_resource" ADD CONSTRAINT "oauth_client_resource_resource_id_oauth_resource_identifier_fk" FOREIGN KEY ("resource_id") REFERENCES "better_auth"."oauth_resource"("identifier") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_consent" ADD CONSTRAINT "oauth_consent_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "better_auth"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_consent" ADD CONSTRAINT "oauth_consent_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "better_auth"."user"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_refresh_token" ADD CONSTRAINT "oauth_refresh_token_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "better_auth"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_refresh_token" ADD CONSTRAINT "oauth_refresh_token_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "better_auth"."session"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "better_auth"."oauth_refresh_token" ADD CONSTRAINT "oauth_refresh_token_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "better_auth"."user"("id") ON DELETE cascade ON UPDATE no action;
CREATE UNIQUE INDEX "api_app_oauth_client_id_idx" ON "api_app" USING btree ("oauth_client_id");
CREATE UNIQUE INDEX "api_connection_live_app_location_idx" ON "api_connection" USING btree ("app_id","location_id") WHERE "api_connection"."revoked_at" IS NULL;
CREATE INDEX "api_connection_location_id_idx" ON "api_connection" USING btree ("location_id");
CREATE UNIQUE INDEX "better_auth_oauth_access_token_token_idx" ON "better_auth"."oauth_access_token" USING btree ("token");
CREATE INDEX "better_auth_oauth_access_token_client_id_idx" ON "better_auth"."oauth_access_token" USING btree ("client_id");
CREATE INDEX "better_auth_oauth_access_token_session_id_idx" ON "better_auth"."oauth_access_token" USING btree ("session_id");
CREATE INDEX "better_auth_oauth_access_token_user_id_idx" ON "better_auth"."oauth_access_token" USING btree ("user_id");
CREATE INDEX "better_auth_oauth_access_token_authorization_code_id_idx" ON "better_auth"."oauth_access_token" USING btree ("authorization_code_id");
CREATE INDEX "better_auth_oauth_access_token_refresh_id_idx" ON "better_auth"."oauth_access_token" USING btree ("refresh_id");
CREATE INDEX "better_auth_oauth_access_token_grant_id_idx" ON "better_auth"."oauth_access_token" USING btree ("grant_id");
CREATE INDEX "better_auth_oauth_client_user_id_idx" ON "better_auth"."oauth_client" USING btree ("user_id");
CREATE UNIQUE INDEX "better_auth_oauth_client_resource_pair_idx" ON "better_auth"."oauth_client_resource" USING btree ("client_id","resource_id");
CREATE INDEX "better_auth_oauth_client_resource_resource_id_idx" ON "better_auth"."oauth_client_resource" USING btree ("resource_id");
CREATE INDEX "better_auth_oauth_consent_client_id_idx" ON "better_auth"."oauth_consent" USING btree ("client_id");
CREATE INDEX "better_auth_oauth_consent_user_id_idx" ON "better_auth"."oauth_consent" USING btree ("user_id");
CREATE INDEX "better_auth_oauth_consent_reference_id_idx" ON "better_auth"."oauth_consent" USING btree ("reference_id");
CREATE UNIQUE INDEX "better_auth_oauth_refresh_token_token_idx" ON "better_auth"."oauth_refresh_token" USING btree ("token");
CREATE INDEX "better_auth_oauth_refresh_token_client_id_idx" ON "better_auth"."oauth_refresh_token" USING btree ("client_id");
CREATE INDEX "better_auth_oauth_refresh_token_session_id_idx" ON "better_auth"."oauth_refresh_token" USING btree ("session_id");
CREATE INDEX "better_auth_oauth_refresh_token_user_id_idx" ON "better_auth"."oauth_refresh_token" USING btree ("user_id");
CREATE INDEX "better_auth_oauth_refresh_token_authorization_code_id_idx" ON "better_auth"."oauth_refresh_token" USING btree ("authorization_code_id");