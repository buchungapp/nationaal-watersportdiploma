-- Custom SQL migration file, put your code below! --

-- Row-level security for every table in public (the generate:all tooling,
-- src/utils/rls.sql). Idempotent for tables that already have it.
DO $$
DECLARE t text;
BEGIN
    FOR t IN
        SELECT table_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
    LOOP
        EXECUTE format('
            ALTER TABLE %I ENABLE ROW LEVEL SECURITY;
        ', t, t);
    END loop;
END;
$$ LANGUAGE plpgsql;