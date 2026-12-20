-- Custom SQL migration file, put your code below! --

-- Row-level security for every table in public that does not have it yet
-- (the generate:all tooling, src/utils/rls.sql). Tables that already have it
-- are skipped: ENABLE ROW LEVEL SECURITY takes an ACCESS EXCLUSIVE lock even
-- when it changes nothing, and the migrator holds it until the run commits.
-- M2 adds no table, so here it changes nothing.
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
