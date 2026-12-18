-- Copy Supabase Auth accounts into better_auth."user", keeping their ids.
--
-- Part of the login move from Supabase Auth to Better Auth
-- (docs/designs/public-api-and-oauth-provider.md, A1 and A3). The expand
-- migration runs it once; the cutover runs it again after the switch, and the
-- contracting migration once more before it restores the foreign key.
--
-- - The source is auth.users, not public."user": accounts without a
--   public."user" row keep their id too (keyless tables may refer to it).
-- - The email is the address people log in with, lower-cased.
-- - Safe to run again: a second run adds new accounts and takes over
--   address changes.
-- - An account whose address Better Auth already holds under another id is
--   skipped instead of failing the whole statement on the unique email
--   index. That happens only to an account created on the old login after
--   the same address signed up on the new one (A3, cutover step 4).
-- - created_at is nullable in auth.users and required here, hence now().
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
