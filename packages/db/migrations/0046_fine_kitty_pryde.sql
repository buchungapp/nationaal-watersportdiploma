-- Contracting migration M2 (docs/designs/public-api-and-oauth-provider.md,
-- "Contracting migration M2"): every public."user" row must have a login
-- account in better_auth."user" with the same id, enforced by the foreign key
-- user_auth_user_id_fk. Once this is applied, the previous build (the one that
-- logs in through Supabase Auth) can no longer run: the accounts it creates
-- have no better_auth."user" row.

-- The foreign key would refuse rows without a login account anyway; this
-- check stops first and says which rows they are (ids only, at most 50).
DO $$
DECLARE
    missing_count bigint;
    missing_ids text;
BEGIN
    SELECT count(*), string_agg(id::text, ', ') FILTER (WHERE rn <= 50)
    INTO missing_count, missing_ids
    FROM (
        SELECT pu.auth_user_id AS id,
               row_number() OVER (ORDER BY pu.auth_user_id) AS rn
        FROM "user" pu
        LEFT JOIN better_auth."user" ba ON ba.id = pu.auth_user_id
        WHERE ba.id IS NULL
    ) missing;

    IF missing_count > 0 THEN
        RAISE EXCEPTION
            '% public."user" row(s) have no better_auth."user" row with the same id%: %',
            missing_count,
            CASE WHEN missing_count > 50 THEN ' (the first 50 by id)' ELSE '' END,
            missing_ids
        USING HINT = 'Resolve these rows first, as described in docs/designs/public-api-and-oauth-provider.md, "Contracting migration M2".';
    END IF;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE "user" ADD CONSTRAINT "user_auth_user_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "better_auth"."user"("id") ON DELETE no action ON UPDATE no action;
