-- Custom SQL migration file, put your code below! --

-- Row-level security for every table in public that does not have it yet
-- (the generate:all tooling, src/utils/rls.sql). Tables that already have it
-- are skipped: ENABLE ROW LEVEL SECURITY takes an ACCESS EXCLUSIVE lock even
-- when it changes nothing, and the migrator holds it until the run commits.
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

-- better_auth holds session tokens and login code hashes. The schema is not
-- exposed through the Supabase API and the API roles have no grants on it;
-- row-level security without policies keeps it closed even if that changes.
-- The application connects as the table owner, which bypasses it.
ALTER TABLE "better_auth"."user" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."account" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."verification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "better_auth"."rate_limit" ENABLE ROW LEVEL SECURITY;

-- Backfill better_auth."user" from auth.users. Same statement as
-- packages/db/scripts/sync-better-auth-users.sql, which the cutover runs again.
INSERT INTO better_auth."user" (id, email, name, email_verified, created_at, updated_at)
SELECT au.id,
       lower(au.email),
       coalesce(pu.display_name, nullif(split_part(au.email, '@', 1), ''), 'Gebruiker'),
       au.email_confirmed_at IS NOT NULL,
       coalesce(au.created_at, now()),
       coalesce(au.updated_at, au.created_at, now())
FROM auth.users au
LEFT JOIN "user" pu ON pu.auth_user_id = au.id
WHERE au.deleted_at IS NULL AND au.email IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM better_auth."user" ba
    WHERE ba.email = lower(au.email) AND ba.id <> au.id
  )
ON CONFLICT (id) DO UPDATE SET email = excluded.email, updated_at = excluded.updated_at;
