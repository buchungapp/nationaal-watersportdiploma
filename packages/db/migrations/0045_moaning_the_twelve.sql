-- Custom SQL migration file, put your code below! --

-- Row-level security for every table in public that does not have it yet
-- (the generate:all tooling, src/utils/rls.sql). Tables that already have it
-- are skipped: ENABLE ROW LEVEL SECURITY takes an ACCESS EXCLUSIVE lock even
-- when it changes nothing, and the migrator holds it until the run commits.
-- Here that is api_app and api_connection.
DO $$
DECLARE t text;
BEGIN
    FOR t IN
        SELECT tablename
        FROM pg_tables
        WHERE schemaname = 'public' AND NOT rowsecurity
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
    END LOOP;
END;
$$ LANGUAGE plpgsql;

-- The OAuth provider's tables hold client secret hashes, signing keys
-- (encrypted), consents and token records. As for the other better_auth
-- tables (0041): row-level security without policies, so the Supabase API
-- roles get nothing even if the schema is ever exposed. The application
-- connects as the table owner, which bypasses it.
ALTER TABLE "better_auth"."jwks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."oauth_client" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."oauth_resource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."oauth_client_resource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."oauth_consent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."oauth_access_token" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."oauth_refresh_token" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."oauth_client_assertion" ENABLE ROW LEVEL SECURITY;
