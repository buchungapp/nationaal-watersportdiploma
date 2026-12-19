-- Accounts that sync-better-auth-users.sql could not carry over into
-- better_auth."user". Read-only.
--
-- Run it right after the cutover's final sync step
-- (docs/designs/public-api-and-oauth-provider.md, A3, cutover step 4). The
-- expected result is no rows; the design document says what to do with each
-- row found. It prints ids only, no addresses.
--
-- reason:
-- - address_taken: an active Supabase account whose address Better Auth
--   holds under another id (better_auth_user_id). The sync skipped it, so
--   that address now logs in to the other id.
-- - deleted, no_address: a Supabase account the sync leaves out on purpose
--   (deleted, or no address to log in with) that still has a public."user"
--   row. Nobody can log in to it, and the contracting migration's foreign key
--   would refuse that row. For deleted, better_auth_user_id is an account
--   that now holds the same address, if there is one.
-- - removed_after_copy: a Supabase account that was deleted or lost its
--   address after it had been copied (better_auth_user_id is the copy, under
--   the same id). The sync carries over active accounts only, so it leaves
--   the copy as it is and the copy's address still logs in.
SELECT au.id AS auth_user_id,
       CASE
         WHEN copy.id IS NOT NULL THEN 'removed_after_copy'
         WHEN au.deleted_at IS NOT NULL THEN 'deleted'
         WHEN au.email IS NULL THEN 'no_address'
         ELSE 'address_taken'
       END AS reason,
       coalesce(copy.id, taken.id) AS better_auth_user_id,
       EXISTS (SELECT 1 FROM "user" pu WHERE pu.auth_user_id = au.id) AS has_public_user
FROM auth.users au
LEFT JOIN better_auth."user" copy
  ON copy.id = au.id AND (au.deleted_at IS NOT NULL OR au.email IS NULL)
LEFT JOIN better_auth."user" taken
  ON taken.email = lower(au.email) AND taken.id <> au.id
WHERE (au.deleted_at IS NULL AND au.email IS NOT NULL AND taken.id IS NOT NULL)
   OR copy.id IS NOT NULL
   OR ((au.deleted_at IS NOT NULL OR au.email IS NULL)
       AND EXISTS (SELECT 1 FROM "user" pu WHERE pu.auth_user_id = au.id))
ORDER BY reason, au.id;
