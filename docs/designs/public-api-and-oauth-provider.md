# Public API and OAuth provider: build spec

Status: DRAFT (awaiting founder review)
Owner: Maurits (Buchung)
Date: 2026-12-18
Related: #505 (plan and context), #450 and #458 (earlier drafts, to be closed), #506 (certificate export)

## 1. What this is

#505 records what we decided and why. This document says what gets built, in which
order, and how we know each piece is done. It covers five tracks:

| Track | Result | Reaches users |
| --- | --- | --- |
| A. Login | Staff sections check the role themselves; login runs on Better Auth instead of Supabase Auth | A0 at once; the login at a cutover the founder schedules |
| B. API v1 | `GET /v1/certificates` and `GET /v1/connection` in Effect HttpApi | Behind `API_V1_ENABLED`, after A and C |
| C. Provider | Apps, connections, the connect flow, client credentials | Behind `OAUTH_PROVIDER_ENABLED`, after A |
| D. Docs | `apps/docs` on fumadocs, with the API reference | Any time |
| E. Small fixes | Merge audit for scripted merges | Any time |

Not in this build: "Log in with NWD" (OpenID Connect), person sharing, write
endpoints, apps owned by a location, self-service registration. Section 14 lists what
was kept open for them.

Only one pull request changes what users see: A2, the login switch. A0 tightens
checks without changing what staff see. Everything else is either additive or behind
a switch that is off.

## 2. Decisions this spec adds to #505

These follow from reading the Better Auth 1.8 beta source and the code on `main`.
Numbers continue from the nine decisions in #505.

10. **Better Auth 1.8 beta, pinned to an exact version**, for login and for the
    provider. Upgrades are deliberate and re-run the flow test in C1.
11. **Our own `api_app` and `api_connection` tables are the source of truth.** Better
    Auth stores the client credential and runs the OAuth endpoints. Its consent record
    is per user; our connection is per location and survives the user.
12. **The consent's reference id is the connection id.** The connect page creates the
    connection row, then tells Better Auth to approve consent with that id as the
    reference. Better Auth has no "consent approved" hook, and a hook would miss
    reused consent; driving it from our own server action avoids both.
13. **The app learns the connection id from the token response** of the
    authorization code grant, as an extra field `connection_id`. Stripe does the same
    with `stripe_user_id`.
14. **The API accepts only client credentials tokens.** A token issued to a user
    through the authorization code grant is refused, even if it is a valid JWT for our
    audience. The code grant exists to hand over the connection id, not to call the
    API.
15. **The connection is named per request in the `NWD-Connection` header**, as Stripe
    does with `Stripe-Account`. One app token serves all of the app's connections.
16. **One secret per app.** Better Auth's rotation replaces the secret at once.
    "Two active secrets" from #505 is dropped while NWD registers partners by hand;
    rotation is agreed with the partner.
17. **Apps are managed on a staff page under `/secretariaat`**, not by a script.
    Staff need to create, suspend and rotate, and a script would need production
    database credentials on a laptop.
18. **Requests are logged as one structured log line each, not in a database
    table.** Bodies are never logged. The lines are kept for 180 days (decision 25).
19. **The rate limiter uses the Redis the app already requires** (`REDIS_URL`),
    through Effect's `RateLimiter`. No new vendor.
20. **The API has a second endpoint, `GET /v1/connection`**, so an app can find out
    which location a connection id stands for. The admin picks the location at NWD;
    without this endpoint the app would not know which school it was connected to
    until the first certificate arrived.
21. **The login switch is done in three steps: expand, switch, contract.** The
    database gains the new tables first, the code switches second, and the foreign key
    is tightened last. No write freeze is needed and the old build keeps working until
    the switch.
22. **Login requests go through Better Auth's HTTP handler, not through direct
    server calls.** The library applies its rate limiter in the handler. A server
    action that calls `auth.api.sendVerificationOTP` skips it, which would leave the
    code email without a limit.
23. **A certificate carries `categories`, a list, instead of `ageGroup`.** #505 named
    the field `ageGroup` and assumed a course has at most one. An age group is one
    kind of category, and courses carry other kinds too: the Jachtzeilen courses also
    have a sailing water. The API returns every category of the course with its kind,
    and a partner finds the age group as the entry whose kind is
    `leeftijdscategorie`.
24. **A partner accepts NWD's partner terms before it gets credentials. NWD signs
    no processing agreement with a partner.** The school decides to connect an app,
    and the app does its work for the school under their own agreement. The app
    does not process the data on NWD's behalf, so the contract the GDPR asks for
    between a controller and its processor (Article 28) does not fit. Whether the
    partner is the school's processor or answers for its own use of the data is
    between the school and the partner. This is the common arrangement:
    - the European Data Protection Board treats a party that receives data for its
      own service as responsible for that use, with no controller-processor
      relation to the sender (Guidelines 07/2020, paragraphs 70 and 92);
    - Stripe's apps agreement says neither side is the other's processor, and
      Shopify binds app developers through its API terms and has them make their
      own data agreements with merchants;
    - the Dutch education privacy covenant, the closest case for minors' data,
      leaves it to the school to decide who receives pupils' data.

    Section 12 lists what the terms say.
25. **Request log lines are kept for 180 days.** No law sets this number. The French
    data protection authority recommends six months to a year for access logs, and
    GitHub keeps an organisation's audit log for 180 days. We take the low end: the
    lines exist to answer which app read a school's data and when, they are not an
    archive, and they hold no holder data (B3). The function logs keep lines for a
    much shorter time (10.2), so this needs a log drain before the first partner.
26. **Login codes are sent from `inloggen@mail.nationaalwatersportdiploma.nl`, and
    a reply goes to `info@nationaalwatersportdiploma.nl`.** A subdomain, as Resend
    advises for sending ("to isolate your sending reputation"), so the login mail
    and the association's own mail on the root domain do not share one. `mail.` and
    not `auth.`, so other mail the app sends to a person can use it later; a
    newsletter would get a subdomain of its own. The subdomain has no mailbox, so
    the message carries a Reply-To, set with `AUTH_EMAIL_REPLY_TO`: without it a
    reply bounces. Resend stores account data in the United States whatever sending
    region is chosen, which belongs in the privacy statement.

## 3. How the pieces fit

```
Partner app                    NWD (apps/web on Vercel)                     Postgres
-----------                    ------------------------                     --------
1. Connect once (browser)
   /api/auth/oauth2/authorize  Better Auth provider
        -> /login              existing login pages (email code)            better_auth.*
        -> /koppelen           our page: pick location, approve
                               server action: write api_connection,         api_connection
                               then oauth2Continue + oauth2Consent
        <- redirect with code
   POST /api/auth/oauth2/token (authorization_code + PKCE)
        <- { ..., connection_id }

2. Get a token (server to server, hourly)
   POST /api/auth/oauth2/token (client_credentials, resource=<API>)
        <- JWT, 1 hour, aud = API, sub = client id

3. Call the API
   GET api.<domain>/v1/certificates
   Authorization: Bearer <JWT>
   NWD-Connection: <connection id>
                               rewrite api.<domain>/v1 -> /api/v1
                               @nawadi/api transport:
                                 verify JWT (local keys)
                                 rate limit per app (Redis)
                                 load connection + app (one query)          api_connection, api_app
                                 rate limit per connection (Redis)
                                 HttpApi: scope gate -> decode -> handler   certificate, ...
                               log line; last_used_at
```

Packages after this build:

| Package | Role | New |
| --- | --- | --- |
| `packages/api-contract` (`@nawadi/api-contract`) | Endpoints, schemas, error envelope, scopes, committed `openapi.json`. Imports only `effect`. | Yes |
| `packages/api` (`@nawadi/api`) | Transport, admission, gate, limiter, handlers, bridge into core | Yes |
| `packages/emails` (`@nawadi/emails`) | React Email templates; first one is the login code | Yes |
| `packages/core` | `auth/` (Better Auth runtime, user repository), `models/api/` (apps, connections), lean certificate query | Extended |
| `packages/db` | `better_auth` schema, `api_app`, `api_connection` | Extended |
| `apps/web` | Auth route, session helpers, `/koppelen`, settings section, staff page, API mount | Extended |
| `apps/docs` | fumadocs site | Replaced |

## 4. Fixed values

Every value below is a constant in one place in the code, with this reason next to it.

| Value | Setting | Reason |
| --- | --- | --- |
| `better-auth`, `@better-auth/oauth-provider` | `1.8.0-beta.11`, exact | A beta: no ranges. 1.8 has fixes we need |
| `effect` | `4.2.1`, exact | `effect/http-api` is tagged unstable: breaking changes may arrive in minor releases |
| Login code | 6 digits, valid 5 minutes, 3 attempts, stored encrypted with the auth secret | 6 digits is today's length, so the screen does not change. The rest is carried over from #450. Encrypted, not hashed: a new request re-sends the code still valid, so someone else asking for a code cannot invalidate yours (see 10.3) |
| Login code requests | 3 per minute per IP address | #450. This is Better Auth's limiter, which counts per IP address and path, not per email address |
| Session | 30 days, renewed while in use | #450 |
| Access token | 3600 seconds | Better Auth's default; also the default at Stripe Apps and Mollie |
| Authorization code | 10 minutes, works once | The maximum RFC 6749 §4.1.2 recommends; the plugin's default. The app's server exchanges it at once |
| Signed connect request | 10 minutes | Must outlive a login by email code (5 minutes) on the way. The plugin has one setting (`codeExpiresIn`) for this and the code |
| Token endpoint requests | 20 a minute per IP address | The plugin's default. A partner's server needs one token an hour; guessing a secret needs orders of magnitude more |
| Authorize endpoint requests | 30 a minute per IP address | The plugin's default. One per connect attempt from an administrator's browser |
| Page size | default 20, maximum 100 | 100 is Stripe's maximum. 20 keeps a request without parameters small |
| Rate limit per connection | 60 requests a minute, fixed window | 6,000 certificates a minute; a large school issues about 1,000 a season |
| Rate limit per app | 600 requests a minute, fixed window | Ten connections at full rate at once. A nightly sync of 50 schools is about 500 requests. It exists so requests with a wrong connection id cannot reach the database without a limit |
| `last_used_at` | written at most once a minute per connection | The settings page shows "last used"; minute precision is enough and it caps writes at 1 a minute instead of 60 |
| Limiter timeout | 200 ms | Redis in the same region answers in single milliseconds; 200 ms means it is down |
| Function time limit | 30 seconds | Existing `apps/web/vercel.json` |
| Cursor length | at most 4,096 characters | Guards the URL; a real cursor is about 150 |
| Error details | at most 20, each message at most 200 characters | Bounds the response to a malformed request |

Three values are agreements or settings outside the code:

| Value | Setting | Reason |
| --- | --- | --- |
| Request log lines | kept for 180 days | Decision 25. The low end of the six months to one year that the French data protection authority recommends for access logs; GitHub keeps an organisation's audit log for 180 days |
| A partner deletes a school's data | within 30 days after the school disconnects | Partner terms (section 12). The period Shopify's API terms give an app after a merchant uninstalls it |
| A partner reports a breach to NWD | within 72 hours of noticing it | Partner terms (section 12). The period in Stripe's apps agreement |

Names that become permanent once the first partner has credentials. They are
configuration until then; the defaults are what the code uses.

| Name | Default | Note |
| --- | --- | --- |
| Issuer | `https://www.nationaalwatersportdiploma.nl/api/auth` | Better Auth's default base path. Login cookies live on `www`, so the authorize endpoint must too |
| API base | `https://api.nationaalwatersportdiploma.nl/v1` | A host rewrite to the same deployment |
| Audience (`resource`) | `https://api.nationaalwatersportdiploma.nl` | The value apps send as `resource` |
| Docs | `https://developers.nationaalwatersportdiploma.nl` | Named for its readers: the help centre for sailors and locations is on the main site, and "docs" would read as more of the same. `docs.`, `developer.` and `dev.` on this domain redirect to it, as do `developers.`, `developer.` and `dev.` on `nwd.nl` |
| Scopes | `certificates:read`, `certificate_holders:read` | From #505 |
| Header | `NWD-Connection` | |

What a partner sees of Better Auth: the path `/api/auth/oauth2/...` in the issuer and
endpoint addresses, and a client id in the library's format. Both are standard OAuth
values that any other server would also have. They would change if we ever replaced
the library, which is why they are listed here as permanent.

## 5. Track A: login migration

Same design as #450: user ids preserved one to one, `auth.users` left untouched,
Storage unchanged. Redone on `main` because #450 is 37 commits behind, its migration
number is taken, and part of it changed an app that no longer exists.

Facts this track relies on (checked on `main`):

- Login is email code only. There is no magic link and no callback route.
- `public.user.auth_user_id` is the only foreign key from an application table into
  `auth.users`. Because of it, every `public.user` row has an `auth.users` row.
- The reverse is not true. Provisioning creates the `auth.users` row first, so an
  interrupted first login leaves an `auth.users` row without a `public.user` row.
- `leercoach.chat`, `leercoach.portfolio`, `leercoach.upload_job` and
  `ai_corpus.source` store the same user id **without** a foreign key. The six API
  routes that write them read the id straight from the session.
- No SQL in the repository uses `auth.uid()`, `auth.jwt()` or `auth.role()`.
- Every Storage call uses the service-role client, so none depends on a user session.
- 43 files in `apps/web` call `getUserOrThrow`; six API routes, three auth actions,
  `session-check.tsx`, the public header's login button and `providers.tsx` call
  Supabase Auth directly.
- The proxy guards `/secretariaat` and `/penningmeester` by the session's email
  address. A0 makes sure it is never the only guard.
- `getUserOrThrow` returns the impersonated user while a system admin is
  impersonating. Code that must know who is really at the keyboard has to read the
  session itself.

### A0. Staff sections check the role themselves

Depends on: nothing. **Do this first and ship it on its own.** It is independent of
the login work and worth having regardless.

- One shared helper, `requireSystemAdmin()`, and one for the financial report.
- Every page under `/secretariaat` and `/penningmeester` calls it, and so does every
  server action that those pages use, wherever the action file lives. A server
  action is a public endpoint: it can be posted to from any path, so a check in the
  proxy or in a layout does not cover it. A safe-action middleware is the simplest
  way to apply it to a whole file of actions.
- A test calls every staff action as a logged-out caller and as a logged-in user
  without the role, and expects a refusal from each.

Acceptance: the test passes; with the proxy's guard commented out, a non-staff user
is still refused at every staff page and action.

### A1. Expand: tables, backfill and unused new code

Depends on: nothing. **Changes no behaviour.** Safe to merge and deploy on its own.

**Database** (`packages/db`)

- `src/schema/better-auth.ts`: `pgSchema("better_auth")` with `user`, `session`,
  `account`, `verification`, `rate_limit`. Columns as in #450's migration. Ids are
  `uuid`.
- `src/schema/user.ts`: `user.auth_user_id` loses its reference to `auth.users`. It
  gets a reference to `better_auth.user` in A3, not here.
- Migration M1, generated with `generate:all` and then edited by hand. Note that
  `generate:all` writes two files, the schema migration and a custom one with the
  row-level-security statements; commit both and their snapshots.
  1. create the schema and tables;
  2. drop `user_auth_user_id_fk`;
  3. run the sync statement below.
- The sync statement, also saved as `packages/db/scripts/sync-better-auth-users.sql`
  because the cutover runs it again:

  ```sql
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
  ```

  It skips an account whose address already belongs to another Better Auth id
  instead of failing on the unique address; the cutover's check lists what was
  skipped (A3).

  Three differences from #450's backfill:
  - **The source is `auth.users`, not `public.user`.** That keeps the id of people
    who have an `auth.users` row but no `public.user` row. They may own leercoach
    rows, and with a new id those would be orphaned.
  - **The email is the one in `auth.users`**, lower-cased. That is the address people
    log in with.
  - It can be run again until the cutover's final sync step, and never after it
    (A3). A second run picks up accounts and address changes made on the old login
    since the first.
- Why dropping the key first is safe: the old build never relied on the database to
  enforce it, and with the key gone the old build can keep creating accounts while
  the new tables fill.

**Core** (`packages/core/src/auth/`), new files that nothing calls yet

- `runtime.ts`: `createBetterAuthOptions()` and `getBetterAuth()`, one cached
  instance per database handle. Options:
  - `drizzleAdapter` on the `better_auth` schema, `generateId: "uuid"`;
  - `emailAndPassword` off;
  - `emailOTP` with the values in section 4, **sign-up enabled** (today anyone can
    create an account by logging in, and invitations rely on it);
  - `rateLimit` on, stored in the database, 100 per 60 seconds;
  - `session` 30 days, no cookie cache, so logging out takes effect at once;
  - secure cookies in production;
  - `databaseHooks.user.create.after` inserts the `public.user` row with the same id.
  - No `bearer()` plugin. #450 needed it for the removed API server.
- `repository.ts`: `getOrCreateUser({ email, displayName? })`, `updateUserEmail`,
  `findUserByEmail`. They write both tables with plain Drizzle statements through
  `useQuery()`, so they take part in the caller's transaction. The bulk import and
  person creation call them inside a transaction. Emails are lower-cased on the way
  in.
- `email.ts`: sends the code through Resend. Without `RESEND_API_KEY` outside
  production it writes the code to the server log and sends nothing. With
  `AUTH_EMAIL_REPLY_TO` set, the message carries that address as Reply-To.

**Emails** (`packages/emails`)

- `renderOtpCodeEmail({ otp, expiresInMinutes })` returns `{ subject, html, text }`.
  Dutch text. Subject: "Je NWD-pincode: 123456"; "pincode" is the word the login
  screens use. The mail has no links and one image, the logo, which the web app
  serves from `/email/logo.png`.
- Exports source, like the other packages since #478.

**Tooling**

- Add `@nawadi/emails` to the root `pnpm test` filter list.
- `snaplet.config.ts`: add `better_auth` with `user` copied and the other tables as
  structure only. Sessions and verification codes are never copied.

Acceptance

- `pnpm db:reset` applies M1 on an empty database and on the seeded one.
- A database test seeds `auth.users` and `public.user`, runs the sync statement, and
  checks: same ids; email from `auth.users`, lower-cased; an unconfirmed address; an
  `auth.users` row without a `public.user` row is copied; a deleted one is not; a
  second run after an address change updates the row and adds nothing.
- Repository tests: `getOrCreateUser` twice with the same address in different case
  returns one id; two concurrent calls create one user; a call inside a transaction
  that rolls back leaves neither row.
- The app still logs in through Supabase exactly as before. `pnpm test`, typecheck,
  formatting and spelling pass.

### A2. Switch: the login runs on Better Auth

Depends on: A1 merged **and M1 applied in production**. Merging this pull request is
the cutover if merges deploy automatically. On this project they do not: Vercel
builds the production deployment and leaves it staged, and promoting it is the
cutover (A3, step 3). Do not merge before the runbook in A3
says so.

- `app/api/auth/[...all]/route.ts`: `toNextJsHandler`.
- `apps/web/src/lib/auth/client.ts`: the Better Auth client with the email code
  plugin. `server.ts`: `getSession()` (cached per request, reads with
  `auth.api.getSession({ headers })`) and `requireSession()`.
- **The login form and the code form call the client**
  (`emailOtp.sendVerificationOtp`, `signIn.emailOtp`), so the requests pass through
  the HTTP handler and its rate limiter (decision 22). The pages, the six-character
  input and the Dutch texts stay. After a successful sign-in the form calls a small
  server action that computes the landing page with the existing
  `getProfileRedirectPath` and redirects. Logging out calls the client's `signOut`.
  The three old auth actions are deleted.
- `/login` accepts `next`, a path on our own site (anything that is not a relative
  path is ignored), and carries it through `/login/code`. After a successful sign-in
  the user lands there instead of on the profile page. `session-check.tsx` honours it
  for users who are already logged in. The connect flow in C2 depends on this.
- `core/models/user/user.ts`: `getOrCreateFromEmail` delegates to the repository; the
  recovery code that read `auth.users` goes. `fromId` keeps its lazy insert as a
  second line of defence, now reading `better_auth.user`. Delete `services/auth/`
  (`getUserIdByJwt` has no callers) and `uncontrolled_schema/auth.ts`.
- `lib/nwd.ts`: `getUserOrThrow` reads the Better Auth session. Its return shape and
  the impersonation logic do not change, so the 43 callers are untouched.
- The six API routes (five under `api/leercoach`, plus `api/upload-job`),
  `session-check.tsx` and the header's login button use `getSession()`.
- `providers.tsx`: PostHog identify and reset follow `useSession`. The distinct id is
  the same uuid as before.
- `proxy.ts` **keeps a real check**. For `/secretariaat` and `/penningmeester` it
  reads the session and applies `isSystemAdmin` or `canViewFinancialReport` to the
  session's email, exactly as today. The matcher is narrowed to those two prefixes;
  Better Auth needs no cookie refresh on other paths.
- Delete `lib/supabase/{client,server,middleware}.ts`, `utils/auth/session.ts` and the
  `@supabase/ssr` dependency. `@supabase/supabase-js` stays for Storage.
- Scripts: `update-user-email` uses `Auth.updateUserEmail`. `seed/users.ts` deletes
  from `public.user` and `better_auth.user`. The seven scripts that call
  `getOrCreateFromEmail` need no change.
- `.env.example` and `apps/web/turbo.json`: add `BETTER_AUTH_SECRET`,
  `BETTER_AUTH_URL`, `AUTH_TRUSTED_ORIGINS`, `RESEND_API_KEY`, `AUTH_EMAIL_FROM`,
  and the optional `AUTH_EMAIL_REPLY_TO`.
  `NEXT_PUBLIC_SUPABASE_ANON_KEY` is no longer read and is removed.
- `supabase/config.toml` keeps `[auth] enabled = true`. Local development and the
  snapshot tooling still expect the schema.

Acceptance

- `grep` for `supabase.auth.`, `auth.getUser(`, `createServerClient`,
  `createBrowserClient` and `@supabase/ssr` in `apps` and `packages` returns nothing.
- By hand, locally: log in with a seeded user, land on the right page, refresh, log
  out. A wrong code three times invalidates that code. **A second request for a code
  for the same address within a minute answers as the first did and sends no mail.**
- A non-admin is refused at every `/secretariaat` and `/penningmeester` page, and
  still refused at each of them with the proxy disabled.
- Impersonation still works for a system admin.
- A leercoach chat created before the switch is still visible to its owner.
- The seed script and the bulk-import fixtures run.
- `pnpm test`, the web tests, typecheck, formatting and spelling pass.

### A3. Cutover runbook and the contracting migration

The founder runs the production steps; production is not reachable otherwise.

**Pre-flight**, all counts, read-only:

```sql
-- 1. Addresses that would collide once lower-cased. Must be 0.
SELECT count(*) FROM (
  SELECT lower(email) FROM auth.users
  WHERE deleted_at IS NULL AND email IS NOT NULL
  GROUP BY 1 HAVING count(*) > 1
) d;

-- 2. Accounts whose two stored addresses differ. Must be 0 before the cutover:
--    role checks read public.user.email in some places and the session's address
--    in others, and after the switch the session carries the auth.users address.
SELECT count(*) FROM "user" pu JOIN auth.users au ON au.id = pu.auth_user_id
WHERE lower(pu.email) <> lower(au.email);

-- 3. People who would be skipped or change status.
SELECT
  count(*) FILTER (WHERE email IS NULL AND deleted_at IS NULL)        AS without_email,
  count(*) FILTER (WHERE banned_until > now())                         AS banned,
  count(*) FILTER (WHERE deleted_at IS NOT NULL)                       AS deleted
FROM auth.users;

-- 4. User ids without an auth.users row, in the columns that hold a user id
--    and have no foreign key (all of them; cutover step 5 lists them). Must be 0.
SELECT count(*) FROM (
  SELECT user_id FROM leercoach.chat
  UNION SELECT user_id FROM leercoach.portfolio
  UNION SELECT user_id FROM leercoach.upload_job
  UNION SELECT contributed_by_user_id FROM ai_corpus.source
        WHERE contributed_by_user_id IS NOT NULL
) k LEFT JOIN auth.users au ON au.id = k.user_id
WHERE au.id IS NULL;
```

A banned Supabase account could log in again after the switch, because Better Auth
knows nothing of the ban. If query 3 reports any, decide per account before going on.

**Rehearsal** on a copy of production: apply M1, run the sync statement a second
time and then the check of step 5, check `count(better_auth."user")` against query
3's complement, start the A2
build against the copy, log in as an existing account, create a new account, then
run the rollback below and log in on the old build as both.

Rehearsed on 19 December 2026 against a copy made with Supabase's "Restore to new
project": every step above passed, and each migration run took a few seconds with
the lock timeout. Two things to know for a next rehearsal. The old login form
refuses some addresses before it sends a code (Supabase rejected an `example.com`
test address), so use a real mailbox for the new account, or produce the code
with the admin API (`POST /auth/v1/admin/generate_link`, type `magiclink`, field
`email_otp`). And the production-like checks of this section are repeated right
before the cutover in any case: the pre-flight queries above.

**No address changes and no deleted accounts during the cutover.** From step 2
of the cutover (M1) until step 5 has passed, no address may change: not with the
staff script for address changes (`packages/scripts/src/update-user-email.ts`,
the only way to change an address on the new build) and not on the old login. Step 4 writes
every address in `auth.users` over the one in `better_auth.user`
(`ON CONFLICT (id) DO UPDATE SET email = excluded.email`), and the staff script
does not write `auth.users`: a change made with it before step 4 is undone in
`better_auth.user` and kept in `public.user`, so the person logs in with the old
address and the two tables disagree. Tell staff before step 2, and keep requests
that arrive until after step 5.

In the same period no account may be deleted in the Supabase dashboard. The old
build has no code that deletes a login account (only the seed script, which
empties the whole database), so a deletion can only be made by hand there. A
deleted account's `auth.users` row is gone, while its copy in `better_auth.user`
stays and can still log in on the new build. Step 5 cannot see that copy: with
nothing left in `auth.users` to compare it with, it looks the same as an account
created on the new build. To be sure anyway, list the `better_auth.user` rows
that have no `auth.users` row and were created before the new build went live
(step 3); copies keep the creation time of their Supabase account:

```sql
SELECT ba.id FROM better_auth."user" ba
LEFT JOIN auth.users au ON au.id = ba.id
WHERE au.id IS NULL AND ba.created_at < '<the moment step 3 went live>';
```

`list-unsynced-auth-users.sql` cannot do this itself, because nothing in the
database records when the new build went live. Each id it lists is handled as `removed_after_copy` in
step 5.

The lookup rests on that creation time. A Supabase account without one is
copied with the moment of the copy instead, so the lookup misses it when the copy
was made at step 4. Supabase's auth server sets the time when it creates an
account, so none is expected; confirm before step 3 that
`SELECT count(*) FROM auth.users WHERE created_at IS NULL` returns 0.

**Cutover**, in a quiet hour:

1. Before the day: sender domain verified at the mail provider (SPF, DKIM); the five
   environment variables and `AUTH_EMAIL_REPLY_TO` set in Vercel (decision 26 has
   the two addresses).
2. Apply M1 in production. The old build keeps working. Run it with a lock
   timeout of five seconds (how to set it follows this list): 0040 drops a foreign key on `public.user`, and 0041 enables row-level
   security on every table in `public` that does not have it yet. Each takes a
   short exclusive lock, and the migrator holds all locks until the run commits.
   Without a timeout, one long-running query on such a table makes the migration
   wait while other requests queue behind it. With the timeout the whole run rolls
   back and can be started again. Five seconds is a judgement: longer than an
   ordinary query here, short enough that queued requests do not pile up.
   When A2 lands together with C1 and E1, as one merge, apply their migrations
   (0042 to 0045) in this step too, with the same timeout. The build that goes
   live in step 3 then contains C1, whose staff pages read its tables, and the
   check for an empty account in step 5 reads them as well. The old build keeps
   working with all of them applied: the rehearsal ran its rollback that way.
3. Merge A2 and promote its production deployment. Vercel does not assign the
   production domain by itself on this project: the merge builds a deployment and
   leaves it staged. From the promotion on, every user is logged out once and logs in
   with a code from the new sender. No Supabase session survives, and none is needed.
4. Run the sync statement (`packages/db/scripts/sync-better-auth-users.sql`) once
   more, for the last time. It picks up accounts the old build created between
   steps 2 and 3 and addresses changed there. Never run it after this step: from
   now on Better Auth is the source of truth for addresses, `auth.users` is no
   longer updated (the staff script for address changes writes only
   `better_auth.user` and `public.user`), and a later run would put old addresses
   back. Until step 5 has passed, no address changes (see above). Keep steps 3
   and 4 minutes apart: an account created on the old build
   between steps 2 and 3 that logs in on the new build before this step gets a
   second id, and this step then skips the original.
5. Right after step 4, run `packages/db/scripts/list-unsynced-auth-users.sql`
   (read-only, ids only). The expected result is no rows. Each row has four
   columns: `auth_user_id`, the Supabase account; `reason`; `better_auth_user_id`,
   a Better Auth account (for `address_taken`, the one that holds the address; for
   `removed_after_copy`, the copy, under the same id; for `deleted`, one that now
   holds the deleted account's address, if there is one; for `no_address`,
   empty); and `has_public_user`, whether a `public."user"` row has the id in
   `auth_user_id`. A second person checks the
   ids in every statement below before it is run. Per `reason`:

   - `address_taken`: Supabase account A (`auth_user_id`) was skipped because
     Better Auth account B (`better_auth_user_id`) holds its address. B was
     created by a login on the new build between steps 3 and 4; A holds the
     person's data. First check that B is empty: that its id appears nowhere but
     in its own `public."user"` row and its `better_auth.session` and
     `better_auth.account` rows. The columns that hold a user id, from
     `packages/db/src/schema`:
     - with a foreign key to `public."user"(auth_user_id)` (psql's `\d "user"`
       lists them under "Referenced by"): `person.user_id`, `token.user_id` and
       `feedback.inserted_by`, which refuse the delete of the row they point at,
       and `api_connection.connected_by_user_id` and
       `api_connection.revoked_by_user_id`, which are set to null by it;
     - without a foreign key, so nothing checks them: `leercoach.chat.user_id`,
       `leercoach.portfolio.user_id`, `leercoach.upload_job.user_id` and
       `ai_corpus.source.contributed_by_user_id`, the columns of pre-flight query 4;
     - in `better_auth`, referring to `better_auth.user(id)` with `ON DELETE
       CASCADE`: `session`, `account`, `oauth_client`, `oauth_access_token`,
       `oauth_refresh_token` and `oauth_consent`.

     This query lists every place where B appears other than its
     `public."user"` row, its sessions and its login accounts. B is empty when it
     returns no rows. Its `api_connection` and `oauth_` lines read tables that
     C1's migrations create. If those are not applied (A2 went live before C1),
     the query fails on them: leave those five lines out, since B cannot appear in
     a table that does not exist:

     ```sql
     SELECT place, n FROM (
       SELECT 'person' AS place, count(*) AS n FROM person WHERE user_id = '<B>'
       UNION ALL SELECT 'token', count(*) FROM token WHERE user_id = '<B>'
       UNION ALL SELECT 'feedback', count(*) FROM feedback WHERE inserted_by = '<B>'
       UNION ALL SELECT 'api_connection', count(*) FROM api_connection
                 WHERE '<B>' IN (connected_by_user_id, revoked_by_user_id)
       UNION ALL SELECT 'leercoach.chat', count(*) FROM leercoach.chat
                 WHERE user_id = '<B>'
       UNION ALL SELECT 'leercoach.portfolio', count(*) FROM leercoach.portfolio
                 WHERE user_id = '<B>'
       UNION ALL SELECT 'leercoach.upload_job', count(*) FROM leercoach.upload_job
                 WHERE user_id = '<B>'
       UNION ALL SELECT 'ai_corpus.source', count(*) FROM ai_corpus.source
                 WHERE contributed_by_user_id = '<B>'
       UNION ALL SELECT 'oauth_client', count(*) FROM better_auth.oauth_client
                 WHERE user_id = '<B>'
       UNION ALL SELECT 'oauth_access_token', count(*)
                 FROM better_auth.oauth_access_token WHERE user_id = '<B>'
       UNION ALL SELECT 'oauth_refresh_token', count(*)
                 FROM better_auth.oauth_refresh_token WHERE user_id = '<B>'
       UNION ALL SELECT 'oauth_consent', count(*) FROM better_auth.oauth_consent
                 WHERE user_id = '<B>'
     ) c WHERE n > 0;
     ```

     - **B is empty**, the expected case: B is minutes old. In one transaction,
       run the query once more (if it returns a row, `ROLLBACK` and go on as for
       a B that is not empty), then delete B and copy A:

       ```sql
       DELETE FROM "user" WHERE auth_user_id = '<B>';
       DELETE FROM better_auth."user" WHERE id = '<B>';
       ```

       followed by the sync statement limited to A (`AND au.id = '<A>'` added
       to its `WHERE`), and `COMMIT`. Nothing refers to B's `public."user"` row
       any more, so its delete succeeds; deleting `better_auth.user` B takes its
       sessions and login accounts with it (`ON DELETE CASCADE`). B no longer
       holds the address, so the sync inserts A. Then run the script and the
       query for B again: the script no longer lists A (it may still list
       other accounts, which are handled on their own), and the query for B
       returns no rows. If the query for B does return
       rows, a request of B that was still running wrote them; note them with
       the two ids and handle them as for a B that is not empty. The person is
       logged out and next logs in as A. If A has no `public."user"` row
       (`has_public_user` is false), nothing is done by hand: the application
       makes it on A's first request after the login (`User.fromId`, which
       `getUserOrThrow` in `apps/web/src/lib/nwd.ts` calls).
     - **B is not empty**: stop. Do not move or delete data by hand from this
       runbook. Leave both accounts as they are, note the ids of A and B, and
       treat them as a separate, reviewed piece of work. Until it is done, the
       person logs in to B and does not see A's data.
   - `removed_after_copy`: account X has the same id in both columns. It was
     copied into `better_auth.user`, and afterwards deleted, or emptied of its
     address, on the old login. The sync never removes a row, so the copied
     address can still log in to X on the new build. Delete the copy:

     ```sql
     DELETE FROM better_auth."user" WHERE id = '<X>';
     ```

     Its sessions and login accounts go with it (`ON DELETE CASCADE`). X's
     `public."user"` row, if it has one, then refers to no login account, as
     for `deleted`. While X's `auth.users` row still exists, the script lists
     it as `deleted` or `no_address`; when that row is gone (an id from the
     lookup under the freeze above), the script cannot see it, and M2's check
     (below) finds it. Either way nothing more is done at the cutover. A later
     login with that address
     creates a new, empty account, as a new sign-up after a deletion does on the
     old login.
   - `deleted` and `no_address`: a Supabase account the sync leaves out on
     purpose (deleted, or no address to log in with) that a `public."user"` row
     still refers to. Nobody can log in to it. Nothing is done at the cutover.
     M2's foreign key cannot be added while such `public."user"` rows exist;
     resolving them is part of preparing M2 (below).
6. Watch login success and mail delivery for a day.

**Setting the lock timeout.** Give the migration command the option:
`pnpm execute-migration --pg-uri … --lock-timeout 5s`. It sets the timeout on the
connection that runs the migration, reads it back there before it starts, and
stops if the answer is not 5 seconds. Run it with `--dry-run` first: that does the
same check, says how many migrations the database has recorded, and applies
nothing.

The option exists because of Supabase's connection pooler
(`*.pooler.supabase.com`). On the direct connection (`db.<project>.supabase.co`),
`PGOPTIONS='-c lock_timeout=5s'` in the environment works as well. Through the
pooler it does not: the pooler drops startup options without an error, on port
6543 and on port 5432 alike, and a migration then runs without a timeout. Through
the pooler, use session mode (port 5432): transaction mode (port 6543) cannot
keep a session setting, and the command refuses to migrate there. The rehearsal
used the direct connection; the cutover and M2 went through the pooler in session
mode, with a script that did what the option does now.

**Done on 19 December 2026.** Pre-flight: all four queries 0, no account without
a creation time. Step 2 at 21:11 UTC in two runs, 0040 and 0041 and then 0042 to
0045, each under a second, with the timeout set on the session; 19,814 accounts
copied. The stack merged as one package, and the deployment was promoted at about
21:23 UTC. Step 4 right after: no account had been created and no address changed
on the old login since step 2. Step 5: no rows.

**Rollback**, possible until the contracting migration. Prepare Supabase Auth
first and bring the old build back after that. The old login creates an account
for any address it does not know, so someone it does not know yet who logs in on
the old build gets a second, empty account.

1. Accounts created since the cutover exist only in `better_auth.user` and
   `public.user`. List them:

   ```sql
   SELECT ba.id, ba.email FROM better_auth."user" ba
   LEFT JOIN auth.users au ON au.id = ba.id
   WHERE au.id IS NULL;
   ```

   Create each in Supabase Auth with the same id, through Supabase's admin API,
   which also writes the `auth.identities` row; a bare insert into `auth.users`
   is not enough.
2. Addresses changed since the cutover must be changed in Supabase Auth as well,
   or their owners get a second account under the new address. List them:

   ```sql
   SELECT ba.id, au.email AS supabase_address, ba.email AS current_address
   FROM better_auth."user" ba JOIN auth.users au ON au.id = ba.id
   WHERE lower(ba.email) <> lower(au.email);
   ```

3. Redeploy the previous build. The new build neither uses nor clears the
   Supabase session cookies, so a browser whose Supabase session is still valid
   is logged in on the old build at once, also if it logged out on the new build.
   Everyone else logs in again with a Supabase code.
4. Straight after step 3, run both lists once more and handle what they return:
   an account created or an address changed on the new build while steps 1 to 3
   ran. With the old build live, nothing new can appear in them.

   One of these people may have logged in on the old build before this step. The
   old login then made them a second account, and Supabase's admin API refuses
   the address in this step, because that account holds it. Find it with
   `SELECT id FROM auth.users WHERE lower(email) = lower('<address>')`. It is
   minutes old. Check that it is empty with the query for account B in cutover
   step 5, using this id. Then delete it through the admin API, delete its
   `public."user"` row if it has one, and create the account with its own id (or
   change the address). This build has no switch that stops new accounts on the
   new login while a rollback is prepared, so this window is repaired afterwards
   and not prevented, the way cutover step 5 repairs `address_taken`.

Steps 1 and 2 put some minutes between the decision and the old login being back.
In the first hours the lists are short, and each account is one admin call.

Rollback is cheap in the first hours and more work every day after. Decide within a
day. The rehearsal confirmed step 1: Supabase's admin API accepts a given id
(`POST /auth/v1/admin/users` with `id`) and writes the `auth.identities` row, and
an account made that way logged in on the old build without getting a second
user row. The rehearsal ran the steps in the earlier order, old build first; the
order above closes the gap that left.

**Contracting migration M2**, a separate small pull request, merged once the cutover
has settled. Migration 0046 adds `user_auth_user_id_fk` again, now pointing at
`better_auth.user`; 0047 is the usual row-level-security step and changes nothing.
It does not run the sync statement (step 4). 0046 first checks that every
`public.user.auth_user_id` exists in `better_auth.user`, and stops with the number
of rows and up to 50 of their ids otherwise. The same check as a query, to run
beforehand:

```sql
SELECT pu.auth_user_id FROM "user" pu
LEFT JOIN better_auth."user" ba ON ba.id = pu.auth_user_id
WHERE ba.id IS NULL;
```

The foreign key would refuse those rows anyway; the check says which they are.
Among them are the rows step 5 lists as `deleted` and `no_address`, and the row
of account A in an `address_taken` case whose B was not empty, when A has a
`public."user"` row. Resolving them comes before M2, as its own reviewed change,
and is not specified here. On 19 December 2026, after the cutover, the query
returned no rows.

Apply it like the other migrations: by hand, before the build that contains it is
promoted, with the lock timeout set as described above. Adding the foreign key
takes a lock on `public.user` and on `better_auth.user` that blocks writes to
both while it checks every row; with some 20,000 rows that is short.

After M2 the old build can no longer run: an account it creates has no
`better_auth.user` row, so its `public."user"` row is refused. Applying M2 is
therefore the end of the rollback above. Apply it when a rollback is no longer
wanted, not before.

**Done on 20 December 2026.** The query again returned no rows, and no account
had been made on the new login yet. 0046 and 0047 at 09:13 UTC in one run of
under a second, with the timeout set on the session; the foreign key is in place
and validated. The rollback above is closed since then.

To mention in the announcement: one forced logout, a different sender address, and a
code that is valid for 5 minutes. How long Supabase codes are valid in production
today is a dashboard setting we could not read.

## 6. Track C: provider, apps and connections

### C1. Tables, configuration and the flow test

Depends on: A1.

**Tables** (`public` schema; `packages/db/src/schema/api.ts`)

`api_app`

| Column | Type | Note |
| --- | --- | --- |
| `id` | uuid, primary key | The id in logs and screens |
| `name` | text, not null | Shown on the consent screen and in settings |
| `owner_type` | enum `vendor`, `location`, not null | `location` is for the later "own apps" slice; the column is here from day one as #505 asks |
| `owner_location_id` | uuid, references `location` | Required when the owner is a location, empty otherwise (check constraint) |
| `vendor_name`, `contact_email` | text | Required for a vendor (check constraint) |
| `oauth_client_id` | text, not null, unique | The client id the partner uses, generated by Better Auth |
| `max_scopes` | text[], not null | The ceiling NWD approved |
| `suspended_at` | timestamptz | Set means refused everywhere |
| `created_at`, `updated_at`, `deleted_at` | | The repository's `timestamps` |

`api_connection`

| Column | Type | Note |
| --- | --- | --- |
| `id` | uuid, primary key | The connection id the app sends |
| `app_id` | uuid, not null, references `api_app` | |
| `location_id` | uuid, not null, references `location` | |
| `scopes` | text[], not null | Approved by the admin; a subset of the app's ceiling |
| `connected_by_user_id` | uuid, references `user`, **on delete set null** | Deleting the account must not remove the connection |
| `connected_by_name` | text, not null | The name at that moment, so the screen can still say who after they leave |
| `connected_at` | timestamptz, not null | |
| `last_used_at` | timestamptz | |
| `revoked_at`, `revoked_by_user_id` | timestamptz, uuid (set null) | |
| `created_at`, `updated_at` | | |

- Unique index on (`app_id`, `location_id`) where `revoked_at` is null: at most one
  live connection per app and location.
- Check constraints: `api_app.max_scopes` and `api_connection.scopes` contain only
  known scopes. Adding a scope later is a one-line migration.
- `api_app.oauth_client_id` references `better_auth.oauth_client(client_id)`, so an
  app cannot outlive or lose its credential record.
- Index on `location_id` for the settings page.
- No foreign key to `person`. Persons are deleted by merges; the name snapshot avoids
  teaching the merge about a new table.

The migration also creates Better Auth's provider tables in `better_auth`: `jwks`,
`oauth_client`, `oauth_resource`, `oauth_client_resource`, `oauth_consent`,
`oauth_access_token`, `oauth_refresh_token`, `oauth_client_assertion`.

**Lock timeout.** Apply C1's migrations in production with the same lock timeout as
M1 in the A3 cutover (five seconds, set as described there, same reason): they add
foreign keys that reference `public.user` and `public.location`, each of which
takes a lock that blocks writes to the referenced table, and their row-level-security
step runs `ENABLE ROW LEVEL SECURITY` on every table in `public` that does not have
it yet, which takes an exclusive lock. The same holds for every production migration
of this build: E1's migrations, which alter `person_merge_audit` and run the same
row-level-security step, and M2 as well.

**Better Auth configuration** (added to `runtime.ts` when
`OAUTH_PROVIDER_ENABLED=1`)

- `jwt()` plugin: EdDSA (Ed25519), the default.
- `oauthProvider` with:
  - `scopes`: the two API scopes only. `openid`, `profile`, `email` and
    `offline_access` are left out until "Log in with NWD" is built, so no ID tokens
    and no refresh tokens exist. The plugin requires `openid` only when its
    `requireOpenId` option is set, which it is not.
  - `grantTypes: ["authorization_code", "client_credentials"]`, stated explicitly.
  - `loginPage`, `consentPage` and `postLogin.page` are all `/koppelen`. That one
    page sends a visitor without a session to `/login?next=…` and takes them back
    afterwards (C2). The library can also resume a request from inside the sign-in
    call, but only when the sign-in carries its signed query; routing everything
    through our own page does not depend on that.
  - `postLogin.shouldRedirect` returns false in exactly one situation: the call is
    a continuation **and** it happens inside our approve action, recognised by an
    `AsyncLocalStorage` entry that names the same user and session. In every other
    case it returns true. The library calls this function again each time our action
    continues or approves the request; returning true there sends the user round in
    a circle and no code is ever issued.
  - `postLogin.consentReferenceId` returns the connection id from that same
    `AsyncLocalStorage` entry, and throws when the entry is missing. On the first
    authorize call the library redirects to our page before it asks for a reference,
    so throwing is safe there.
  - `disabledPaths` (the HTTP handler answers 404; server code still calls what
    it needs through `auth.api`): the registration endpoint, the self-service
    client endpoints and the consent list, update and delete endpoints, because
    consent is managed through our connection, not through the library's own
    screens; the OpenID Connect userinfo and end-session endpoints and the jwt()
    plugin's `/token`; introspection and revocation (the API verifies its
    self-contained tokens against the published keys and never asks the
    provider); the continue and consent steps, which only the connect page's
    actions call, in-process; pushed authorization requests; and the library's
    own copy of the discovery document under the base path, which the root
    route below replaces.
  - `beforeAuthorization`: a request with `prompt=login`, `prompt=create` or
    `max_age` is refused back to the app with `login_required` (OIDC Core
    §3.1.2.1) before the user is sent anywhere. The connect page cannot force a
    new sign-in: after approving, the library would send the admin to log in
    again, round and round. `prompt=none` ends with the library's
    `interaction_required`, because the connect page is always needed.
  - `advertisedMetadata.token_endpoint_auth_methods_supported`:
    `client_secret_basic` only (see the metadata route below).
  - `codeExpiresIn` and `rateLimit` for the token and authorize endpoints: set
    to the values in section 4, which were the library's defaults.
  - The library's logger is redacting (`auth/logger.ts`), for every instance and
    not only with the provider on: errors are logged by class and code, never by
    message. Its exceptions can carry credentials in SQL parameters, and the
    login's own queries carry session tokens and login codes.
  - `resources`: one, the audience from section 4. Per-client resource enforcement
    stays on, its default.
  - `m2mAccessTokenExpiresIn: 3600`.
  - `clientPrivileges`: allows creating, updating, rotating and setting client
    credentials scopes only for a session that passes `isSystemAdmin` and is not
    impersonating. Refuses everything else. Without this option any logged-in user
    could register a client.
  - `clientReference`: returns one fixed owner value, so a client is not owned by
    the staff member who created it. Otherwise deleting that account deletes the
    client.
  - `customTokenResponseFields`: for the authorization code grant, returns
    `{ connection_id: verificationValue.referenceId }`. Nothing for other grants.
  - `customAccessTokenClaims`: when there is no user, which is the client
    credentials grant, adds the claim `<audience>/grant` with the value
    `client_credentials`. The API requires it (C3).
  - Dynamic client registration stays off.
- `onAPIError.throw: true`, with the web app's `/api/auth` route calling
  `handleAuthRequest`: an error that is not an `APIError` (a database error, a
  bug) is thrown out of the handler and logged by class and code only, then
  answered with an empty 500. Without it the router prints the whole error, and
  a database error's message carries the query's bind values. `APIError`s are
  answered by the router as before.
- `getBetterAuth()` hands out an instance bound to the database handle it is given,
  including a transaction handle. That is what lets the approve action run the
  connection write and the library's consent write in one transaction.
- Every client is created with: a generated id, confidential, grants
  `authorization_code` and `client_credentials`, PKCE required, consent never
  skipped, exact redirect addresses, `scopes` and `clientCredentialsScopes` equal
  to the app's ceiling, and a link to the API resource.
- A redirect address is `https`, or plain `http` on exactly `localhost` or
  `127.0.0.1` (any port) for a partner's development setup. That holds in every
  environment: partners develop against production. Google and Microsoft Entra
  make the same exception for web applications (Google: "For testing, you can
  specify URIs that refer to the local machine, such as
  `http://localhost:8080`"; Microsoft: "Redirect URIs must begin with the scheme
  `https`, with exceptions for some localhost redirect URIs"). Stripe has no
  such exception in live mode. `https` on a loopback host is refused, as the library refuses it for
  web clients. The rule is one function in core (`redirectUriProblem`), which
  the staff form uses to say what is wrong. Staff register a separate
  development app for a partner's localhost addresses, so a production app has
  `https` addresses only. Decided on 20 December 2026; before that
  `http://localhost` was accepted outside production only, which helped no
  partner.
- Metadata route in `apps/web`: RFC 8414 at
  `/.well-known/oauth-authorization-server/api/auth`, served through the plugin's
  helper, with the entries for what is not offered removed; see 10.3. OpenID
  discovery waits for "Log in with NWD".

**Core** (`packages/core/src/models/api/`)

- `App.create`, `App.update`, `App.suspend`, `App.resume`, `App.rotateSecret`,
  `App.list`. Each writes `api_app` and the Better Auth client together, through the
  library's admin functions with the staff member's session, so the ceiling, the
  client's `scopes` and its `clientCredentialsScopes` cannot drift. `suspend` also
  disables the client, which stops new tokens. Lowering a ceiling does not rewrite
  connections; the API intersects with the current ceiling on every request.
- `Connection.approve({ appId, locationId, scopes, userId, displayName })`: returns
  the live connection for that app and location with its scopes replaced, or creates
  one. `connected_by` keeps the first person.
- `Connection.revoke({ id, locationId, userId })`: the connection must belong to
  that location. It is marked revoked and the library's consents for it are
  removed in one transaction, so a code issued for it can no longer be
  exchanged and a failure leaves the connection live. Revoking an already
  revoked connection changes nothing and succeeds, so a retry succeeds.
- `Connection.listForLocation(locationId)`.
- `Connection.resolve({ id, oauthClientId })`: the one query the API runs per
  request. Returns the connection with its app and whether the location still
  exists, or nothing.
- `Connection.touch(id)`: `UPDATE … WHERE last_used_at IS NULL OR last_used_at <
  now() - interval '1 minute'`.

**The flow test** replaces the throwaway spike from #505. It runs in-process against
the local database by calling the auth handler with `Request` objects, and is the
proof that the design works on this version. It must show:

1. A staff session creates an app; the secret is returned once. A session that is
   not staff, and a staff session that is impersonating, are refused. The open
   registration endpoints are refused for everyone.
2. `GET /oauth2/authorize` with PKCE (S256) for a logged-in location admin leads to
   `/koppelen`; a request without PKCE, with `plain`, or with a redirect address that
   differs by one character, is refused.
3. Approving writes one `api_connection` row and redirects with a code.
4. The token response for that code contains `connection_id`.
5. Approving again for the same app and location returns the same id. The same
   admin approving a second time is the case where the library finds its stored
   consent and answers the continue call with the final redirect and a code
   straight away; the action must handle that answer as well as the consent
   redirect. For a second location, a different id.
6. If the library's consent call fails, no connection row and no scope change
   remain. The connection write and the consent write share one transaction.
7. `client_credentials` with `resource` returns a JWT with `aud` equal to the
   audience, `sub` and `client_id` equal to the client id, the grant claim, and only
   scopes within the ceiling. A scope outside the ceiling is refused. Without
   `resource` the token is opaque.
8. A token from the code grant, requested with `resource`, does not carry the grant
   claim.
9. Deleting the approving user leaves the connection in place with
   `connected_by_user_id` empty.
10. After `App.rotateSecret` the old secret is refused. After `App.suspend` no token
    is issued.

### C2. Screens

Depends on: C1 and A2. All screen text is Dutch.

**`/koppelen`** (connect page; `(auth)` route group)

- Reached from the authorize endpoint with the library's signed query. Opened
  without one, or with one whose signature does not verify or has expired (the
  library's default is 10 minutes), it shows an explanation and nothing to approve.
- Without a session it redirects to `/login?next=` with its own address, signed
  query included, and the login returns here.
- When a live connection for this app and location already exists, the page says so
  and shows what approving would add or remove.
- Shows the app's name, the locations where the user is `location_admin` (a picker
  when there are several, none preselected), and what the app will be able to do,
  derived from the requested scopes.
- Use the consent text in section 15.2. In the effective access summary, show the
  diploma number, name and date of birth only when both scopes are requested.
  On reconnect, the grant comparison also explains when a holder grant
  depends on certificate access. Retain the assurances
  from #505 that the app cannot change data or see progress and that the
  school can revoke access in settings.
- A user who is admin of no location sees that only a location admin can connect an
  app, and a button that returns to the app with `access_denied`.
- The school approves all requested scopes or none. `api_connection.scopes` stores
  them, so partial approval can be added later without a schema change.
- "Toestaan" is a server action. Next.js refuses server actions from another origin,
  which covers cross-site request forgery. The action, in this order:
  1. requires a session, read from Better Auth directly and not through
     `getUserOrThrow`, and refuses while the impersonation cookie is set. The
     library stores its consent under the real session user, so the role check must
     be about that same person;
  2. verifies the signed query again and takes the client id and scopes from it,
     never from form fields;
  3. checks the user is `location_admin` of the chosen location, now;
  4. checks the app exists, is not suspended, and asks nothing above its ceiling;
  5. in one transaction, with the user, session and connection id in the
     `AsyncLocalStorage`: `Connection.approve`, then `oauth2Continue`. If that
     answers with the consent step, `oauth2Consent` with `accept: true`; if it
     answers with the final redirect, use that;
  6. redirects to the address the library returns. Any other answer is an error and
     rolls the transaction back.
- "Weigeren" sends `accept: false`.
- Errors shown to the user are fixed texts. The shared action client returns the
  thrown message to the browser, so these actions never throw a library or database
  message.

**Location settings** (`/locatie/[location]/instellingen`)

- New section "Koppelingen": app name, what it can see, connected by, connected on,
  last used, and "Verbreken" with a confirmation dialog.
- The action follows `update-location-socials-action.ts`. The authorization
  (`location_admin` of this location) lives in the `nwd.ts` function it calls, like
  the other settings actions, and that function passes the location to
  `Connection.revoke`.
- Any current admin of the location can disconnect, whoever connected.
- Disconnecting takes effect on the next API request.

**Staff page** (`/secretariaat/api-apps`, `isSystemAdmin` only, checked in the page
and in every action)

- List of apps with owner, ceiling, number of live connections, status.
- Create (name, vendor, contact address, redirect addresses, ceiling). The client id
  and secret are shown once, with a copy button and a warning that the secret cannot
  be shown again.
- Suspend and resume. Rotate secret, with the same one-time display.

Acceptance

- End to end by hand with a small test client (a script that opens the authorize URL
  and exchanges the code): start logged out, log in with a code, arrive at
  `/koppelen`, connect, see the connection in settings, disconnect.
- A user who is admin of two locations must choose; nothing is preselected.
- A non-admin cannot approve for a location by posting to the action. An admin of
  school X cannot approve for school Y, nor disconnect Y's connection.
- A non-staff user gets nothing at `/secretariaat/api-apps` or its actions.

### C3. Real admission in the API

Depends on: C1 and B3. Replaces the injected test principal in the API transport.

- Verify the bearer token with the plugin's resource client, given our own auth
  instance so it uses the local keys: issuer, audience and EdDSA are pinned.
- Require the grant claim, and require `sub` to equal `client_id`. Together they
  refuse tokens issued to users (decision 14). The claim is the explicit signal; the
  equality check does not depend on user ids and client ids never colliding.
- Read `NWD-Connection`, call `Connection.resolve`, and refuse when the app is
  suspended or deleted, the connection is revoked, or the location is deleted.
- Effective scopes: those in the token, and in the connection, and in the app's
  current ceiling.
- After the response: `Connection.touch`.
- Resuming a suspended app within the hour makes its unexpired tokens work again.
  That is intended: the suspension, not the token, is the control.

Acceptance: the pipeline tests of B3 run against real tokens from C1's flow, and
add: a user's token is refused with 401; a revoked connection is refused on the very
next request with the token still valid; another app's connection id is refused; a
scope removed from the ceiling stops working without touching the connection.

## 7. Track B: API v1

The layout is a contract package that imports nothing but `effect`, and a runtime
package. Credentials are checked in a transport step before HttpApi runs; HttpApi's
security declarations exist for the OpenAPI document and for handing the principal to
handlers.

### B1. Contract package

Depends on: nothing.

- `src/Api.ts`: `NwdApi`, prefix `/v1`, one group with `listCertificates` and
  `getConnection`.
- `src/schemas.ts`: `Certificate`, `CertificatePage`, `Connection`, `Cursor`,
  `PageLimit`, the query schema.
- `src/errors.ts`: the envelope and the error classes.
- `src/scopes.ts`: the scope list and `requiresScope(scope)`, an annotation that
  both feeds the gate and sets the operation's `security` entry in OpenAPI.
- `src/security/AppBearer.ts`: middleware tag, provides the current principal.
- `src/generate-openapi.ts` writes `openapi.json` at the package root (OpenAPI 3.1).
  The generator's bearer scheme cannot carry scopes, so the document is transformed
  to declare an `oauth2` security scheme with the `clientCredentials` flow, the token
  address from section 4 and both scopes with a description. Each operation lists
  the scope it needs. The `NWD-Connection` header is a required parameter on both
  operations.
- Tests: the committed `openapi.json` equals the generated one; route decoding; the
  contract source imports only `effect` and its own files.
- Add the package to the root `pnpm test` filter list and to CI.

**`GET /v1/certificates`**, scope `certificates:read`

- Query: `limit` (1 to 100, default 20), `cursor`, `issuedAfter` (inclusive),
  `issuedBefore` (exclusive). Dates are ISO 8601 with an offset.
- Response: `{ items: Certificate[], nextCursor: string | null }`, sorted by
  `issuedAt` ascending, then `id`.
- Only issued, not withdrawn, already visible certificates of the connection's
  location.

`Certificate`:

| Field | Type | Holder scope needed |
| --- | --- | --- |
| `id` | uuid | |
| `issuedAt` | ISO 8601 date-time, UTC, six fractional digits | |
| `title` | non-empty string: course title, a space, degree title | |
| `location` | `{ id: uuid, handle: string, name: string }` | |
| `course`, `discipline`, `gearType` | `{ handle: string, title: string }` | |
| `degree` | `{ handle: string, title: string, rank: integer }` | |
| `categories` | list of `{ type: { handle: string, title: string } or null, handle: string, title: string }` | |
| `curriculumId` | uuid (section 15) | |
| `moduleIds` | ordered list of distinct UUIDs (section 15) | |
| `holder.id` | uuid | |
| `holder.firstName` | string | Yes |
| `holder.lastNamePrefix`, `holder.lastName` | non-empty string or `null` | Yes |
| `holder.dateOfBirth` | `YYYY-MM-DD` or `null` | Yes |
| `number` | string of 10 characters | Yes |

- Titles and the location name fall back to the handle when none is stored, so they
  are never empty.
- `categories` holds every category linked to the course (`course_category`), an
  empty list when there is none. `type` is the category's direct parent, or `null`
  when it has none. Order: type weight, type handle, category weight, category
  handle; categories without a type last.
- Without `certificate_holders:read` on the connection, the four holder fields and
  `number` are **absent**, not null: `holder` is `{ id }`.
- The schema has two variants, with and without holder data. The export in #506 keeps
  the original full variant without the section 15 additions.

**`GET /v1/connection`**, no scope beyond a live connection

- Response: `{ id, location: { id, handle, name }, scopes, connectedAt }`.

**`GET /v1/openapi.json`**: the document itself, no credential, no connection header,
`Cache-Control: public, max-age=300`.

**Errors.** One envelope, camelCase like the resources:

```json
{ "error": { "code": "connection_inactive", "message": "…", "docUrl": "https://developers.nationaalwatersportdiploma.nl/docs/api/errors#connection_inactive", "requestId": "…", "details": [{ "path": "query.limit", "message": "…" }] } }
```

`code` is fixed per error and is what a client acts on. `docUrl` is a plain string in the
contract, as Stripe's `doc_url` and GitHub's `documentation_url` are: it is for a person to
read, and the documentation can then move without breaking a client that validates
responses against the published schema.

| Status | Code | When |
| --- | --- | --- |
| 400 | `validation_failed` | Bad path parameter or query, bad or mismatched cursor, missing or malformed `NWD-Connection` |
| 401 | `unauthorized` | No token, bad token, a user's token, a suspended or deleted app. With `WWW-Authenticate: Bearer`. The app is checked at the connection step, so a suspended app's request without `NWD-Connection` gets the 400 first |
| 403 | `connection_inactive` | One code for unknown connections, connections belonging to another app, revocations and deleted locations |
| 403 | `forbidden` | The connection lacks the scope the endpoint needs |
| 404 | `not_found` | Unknown route, missing or unpublished resource, wrong host or disabled API |
| 429 | `rate_limited` | With `Retry-After` |
| 500 | `internal_error` | Anything unmapped. The log gets the error class and stack, never a message that could contain data |
| 503 | `service_unavailable` | The database cannot be reached (a connection-class error), while checking the token's keys, the connection or reading API data |

When several apply, the first in this order wins: switched off or wrong host (404),
unknown route (404), token (401), per-app rate limit (429), connection header (400),
connection (403, or 401 for a suspended or deleted app), per-connection rate limit
(429), scope (403), path parameters (400), query (400).

Every response carries `X-Request-Id` (the caller's, if it is 1 to 128 characters of
`[\w.-]`, otherwise a new uuid), `X-Content-Type-Options: nosniff`, and
`Cache-Control: private, no-store` except the OpenAPI document. No CORS headers: this
API is called from servers, and a client secret must never be in a browser.

**Certificate cursor.** Opaque base64url of `{ v: 1, issuedAt, id, f }`, taken from the last row
returned. `issuedAt` keeps all six fractional digits. `f` is a hash of the filters in
a canonical form; a cursor used with other filters is a 400. The cursor is not
signed. Changing it can only move the caller around inside results the connection is
already allowed to read.

### B2. The certificate query in core

Depends on: B1 and #506 merged.

- Move `queryCertificateExport` from `packages/scripts/src/utils/certificate-export.ts`
  to `packages/core/src/models/certificate/issued.ts` as
  `Certificate.listIssued({ locationIds, issuedAfter?, issuedBefore?, after?, limit })`.
  Same joins, same visibility rule, same title and fallback rules. It reads through
  `useQuery()`, so it runs inside the caller's transaction.
- Keyset paging: `(issued_at, id) > (:issuedAt, :id)`, fetch `limit + 1`. The index
  `certificate_idx_location_issued_at` covers location and issue date. It does not
  include `id`; ties on a microsecond timestamp are rare enough that the sort of the
  few tied rows costs nothing.
- The export script keeps its own job: validating the location handles, the single
  read-only repeatable-read snapshot, the count of certificates left out by the
  visibility rule, the per-location summary and the file safeguards. It calls
  `listIssued` in a loop inside that snapshot.
- The export script validates each item with `ExportCertificate` in the
  contract. The API extends that file format with curriculum and module
  references. The export continues to reject extra fields.
- Database tests: paging returns every row exactly once across pages, including rows
  whose `issued_at` differ by one microsecond and rows that share one; the location
  filter; both window bounds; the three exclusion rules.

### B3. Runtime package and mount

Depends on: B1, B2. Uses an injected `resolvePrincipal` until C3 lands.

- `src/pipeline.ts`, in the order of the precedence list in B1:
  1. switch (`API_V1_ENABLED`), host, request id, the public OpenAPI document;
  2. the token, through `resolvePrincipal(request)`;
  3. the per-app rate limit;
  4. the connection;
  5. the per-connection rate limit;
  6. HttpApi;
  7. the log line and, deferred, `Connection.touch`.
  The token is checked before any limiter so the limiters can key on the app and the
  connection, as #458 found. Verifying a signature costs no database call.
- `src/scope-gate.ts`: group-level middleware. It reads the endpoint's required
  scope and fails with 403 before the request is decoded. An endpoint with the
  bearer middleware but no scope annotation is a defect, not an open door;
  `getConnection` is annotated explicitly as needing none.
- `src/envelope.ts`: turns schema errors, handler failures and defects into the
  envelope.
- `src/limiter.ts`: Effect `RateLimiter`, fixed window, Redis store, prefix
  `api-v1:`. Headers `X-RateLimit-Limit`, `X-RateLimit-Remaining`,
  `X-RateLimit-Reset` describe the per-connection limit. They are on every response
  once the connection has been found, errors after that step included; a 429 from
  the per-app limit carries only `Retry-After`. The transport owns one
  long-lived `ioredis` client for the process; core's Redis context is scoped to a
  single job and is not used here. If Redis does not answer within the timeout, the
  limiter falls back to a per-instance counter and logs `limiter_degraded`, at most
  once a minute per instance. Without `REDIS_URL` every request runs this way. On
  serverless instances that is close to no limit at all while Redis is down. v1 is
  read-only and every caller is a registered app we can suspend, so failing open is
  the smaller harm; the alert in section 12 is what makes it visible.
- `src/core-bridge.ts`: runs a promise from core inside `Effect.tryPromise` and
  classifies thrown errors; an unknown error becomes a defect.
- `src/handlers.ts`: `listCertificates` calls `Certificate.listIssued` for the
  principal's location and returns the variant that matches the effective scopes;
  `getConnection`.
- Log line `api_request`: request id, app id, connection id, location id, operation,
  status, item count, duration, remaining rate limit. Never a name, a date of birth,
  a diploma number, a token or a query string.
- Mount: `apps/web/src/app/api/v1/[[...path]]/route.ts`, Node runtime, the package
  imported lazily, the transport cached on `globalThis`. The mount strips the `/api`
  prefix before handing the request on, and passes Next's `after()` as the way to
  defer `Connection.touch`. With the switch off, every path answers 404 in the
  envelope and the package is never loaded.
- Host: two `beforeFiles` rewrites in `next.config.mjs` with a host condition, so
  they win over every existing route, `/api/auth` included. On the `api.` host, `/v1/:path*` goes to `/api/v1/:path*` and every other path goes to a route
  that answers the enveloped 404. No change to `proxy.ts`. The transport refuses
  requests that did not arrive on the API host, except when a development setting
  allows any host.
- Tooling: `effect` and `@effect/language-service` in the workspace catalog, the
  language-service diagnostics as a script in both packages and a CI step, both
  packages in the root `pnpm test` filter list.

Acceptance

- Pipeline tests drive the transport in-process with `Request` objects and fakes for
  the principal, the limiter and the bridge: every row of the error table and the
  precedence order; the gate answering 403 before a 400; holder fields present and
  absent by scope; a location never seeing another location's certificates; the 61st
  request in a minute getting 429 with `Retry-After`; the log line containing none
  of the forbidden fields.
- With `API_V1_ENABLED` unset, `/api/v1/certificates` answers 404.
- A request to `/api/v1/certificates` on the `www` host answers 404.
- Database query logging and error capture are checked for this path: neither
  records parameter values or response bodies.

## 8. Track D: docs

### D1. Move `apps/docs` to fumadocs

Depends on: nothing.

- A Next 16 app with `fumadocs-core`, `fumadocs-ui`, `fumadocs-mdx`, Tailwind 4.
  English only; no language routing.
- Files: `next.config.mjs` (with the fumadocs MDX plugin), `source.config.ts`
  (`defineDocs` on `content/docs`), `postcss.config.mjs`, `tsconfig.json`,
  `app/layout.tsx`, `app/global.css` (NWD blue `#0047ab` as the accent),
  `app/page.tsx` redirecting to `/docs`, `app/docs/layout.tsx`,
  `app/docs/[[...slug]]/page.tsx`, `app/api/search/route.ts`, `lib/source.ts`,
  `content/docs/*` with `meta.json`. The generated `.source` folder is ignored by
  git and by Biome.
- The three existing pages move over. `Card` and `CardGroup` become `Cards` and
  `Card`; `Note` and `Warning` become `Callout`; `Accordion` becomes fumadocs'
  accordion. The quickstart is checked against the current README while moving it.
- Redirects for the old addresses: `/introduction` to `/docs`,
  `/development/quickstart` to `/docs/development/quickstart`, `/support` to
  `/docs/support`.
- The docs app declares its own Zod 4 if fumadocs requires it; the workspace catalog
  stays on Zod 3.
- Remove `mintlify`, `mint.json`, the Mintlify starter README, the `mintlify` entry
  in `cspell.config.yaml`, and the Mintlify note on the CI audit job.
- `vercel.json`: deploy from `main` only.
- CI: typecheck and build the docs app.

Acceptance: `pnpm --filter @nawadi/docs build` passes; the three pages render with
navigation and search; the three old addresses redirect; no Mintlify reference is
left in the repository.

### D2. API guides and reference

Depends on: D1 and B1.

- `fumadocs-openapi` renders the reference. `lib/openapi.ts` imports
  `packages/api-contract/openapi.json` and generates one page per operation under
  `/docs/api/reference`. The interactive playground is off: there is no sandbox and
  the data concerns minors.
- `app/openapi.json/route.ts` serves the document for download.
- Guides under `/docs/api`, written for a developer at a booking platform:

| Page | Says |
| --- | --- |
| Overview | What the API is for, who can use it, how to ask for access |
| Connect a school | The authorize request, PKCE, the redirect, the token response with `connection_id`. Connecting again gives the same id; connecting after a disconnect gives a new one |
| Authenticate | Client credentials with `resource`, caching the token for its lifetime, the `NWD-Connection` header. The token is opaque to the app: do not read its contents |
| Certificates | The resource, field by field, with the two scopes |
| Staying in step | Section 10.1 of this spec: re-read the window; key on certificate `id`; `holder.id` can change |
| Pagination | `limit`, `cursor`, `nextCursor` |
| Errors (`/docs/api/errors`) | One heading per code, whose anchor is the code itself, matching `docUrl` |
| Rate limits | Both limits and the headers |
| Versioning | Additive changes within v1; ignore unknown fields; treat ids and cursors as opaque |
| Personal data | What the holder scope reveals, that most holders are minors, and that the diploma number with the issue date opens the public diploma page |

A test fails when an error code in the contract has no heading on the errors page.

## 9. Track E: small fixes

### E1. Scripted merges write audit rows

`persons:duplicates:merge` and `merge-persons.ts` call `mergePersons` without audit
metadata, so those merges leave no row in `person_merge_audit`. The later lookup from
a former person id to the surviving one would miss them.

- `person_merge_audit.performed_by_person_id` and `location_id` become nullable, and
  the source enum gains `script`.
- The input validator of `mergePersons` (`person.ts`, the `auditMetadata` object)
  accepts source `script` with neither a performing person nor a location, and
  still requires both for the other sources.
- Both scripts pass `auditMetadata` with source `script`.
- Past scripted merges cannot be recovered. The docs say a former id may not resolve.

## 10. Known limits

### 10.1 `issuedAfter` is not a change feed

A consumer that only asks for certificates issued after its last one will miss:

- a certificate that was issued earlier but became visible later (`visible_from` in
  the future at the time of the previous read);
- a certificate that was withdrawn after it was read;
- a holder whose person was merged, which changes `holder.id` on old certificates.

For v1 the guidance is to re-read the season's window on a schedule and compare by
certificate `id`. A school's season is about ten pages, so this is cheap. A real
change feed is later work and would be a new endpoint, not a change to this one.

### 10.2 Others

- **A beta in the login path.** Accepted in decision 10. The version is pinned and
  the flow test in C1 is the guard on every upgrade.
- **One secret per app.** Rotation needs a moment agreed with the partner.
- **A token outlives a suspension by up to an hour** at the token level. The
  per-request check on the app and the connection closes that for our API.
- **`effect/http-api` may break in a minor release.** Pinned. The committed
  `openapi.json` is a snapshot: its test checks that the file equals the document
  generated from the code in the same commit. An upgrade that changes the generated
  document therefore fails that test until the file is regenerated, and the change
  shows in the diff of the file. The test does not judge whether the change is
  compatible for partners; the reviewer of that diff does.
- **A certificate `id` leads to completed modules, not to a name.** The public
  diploma page is addressed by the certificate id. Without the matching number and
  issue date it shows the course, the school and the completed modules, and no
  name: not on the page, not in its metadata or link preview. An app needs `certificates:read` to receive the certificate
  ID and issue date. With that scope alone it can see completed modules
  without the holder's name. With both scopes it also receives the number.
  The number and issue date open the full page: that adds the place of birth
  and the PDF, neither of which the API returns. The Personal data guide says so;
  section 15 adds modules to the connect page. Place of birth stays outside the API.
  Hiding the modules as well would mean changing what the share link shows or
  giving the API its own certificate ids; neither is part of v1.
- **An approval can be submitted again.** The signed connect request stays valid
  for 10 minutes and nothing records that it was decided. An administrator can
  submit the same request again after approving, declining or disconnecting, and
  an administrator of several schools can submit it for another of their schools
  than the one the screen showed. Both need that administrator's own session: the
  action refuses cross-site requests, and the role for the submitted school is
  checked on every submission. Closing it takes a single-use record per request on
  our side, bound to the session and the chosen school; not built in v1.
- **On the API host, two rules run before the host rewrite.** Next.js applies
  redirects and the proxy before `beforeFiles` rewrites, so on the `api.` host a
  legacy redirect path answers with that redirect and `/secretariaat/…` with the
  login redirect, instead of the API's 404. No data is involved.
- **Another address of the web app could answer as the provider.** Any host
  that reaches the web app serves the OAuth endpoints, while the tokens and the
  metadata name the canonical issuer. Checked on 20 December 2026 with the
  provider on: Vercel's per-deployment addresses sit behind its login, and the
  project's own `vercel.app` address did serve the key set and the token
  endpoint. That address now redirects to `www` in the project's domain
  settings; no host check was added to the handler. The hourly cron is not
  affected: it arrives on the deployment's own address. An address added to the
  project later that is not a redirect would answer as the provider again.
- **Soft-deleted persons are not filtered** from certificates, as in #506 and the
  existing list.
- **Request log lines are not yet kept for 180 days.** They go to the function
  logs, which Vercel keeps for one day on the Pro plan, three on Enterprise and 30
  with its Observability Plus add-on. Decision 25 needs a log drain to a store set
  to 180 days. That is set up before the first partner (section 12); until then
  the Personal data guide names no period.
- **The login rate limit is per IP address, not per email address.** Someone
  spreading requests over many IP addresses can still make us send code emails to
  one person. This is
  Better Auth's built-in behaviour and what Supabase did before.

### 10.3 Where the build differs from this spec

Found while reconciling the guides with the code (D2 follow-up). The guides
describe the built behaviour.

- **Client authentication is HTTP Basic only.** Every client is registered with
  `client_secret_basic`; a secret sent as form parameters is refused with 400
  `invalid_client`, and a request with no client id at all with 400
  `invalid_request`. A wrong secret, an unknown client or a suspended app is 401
  `invalid_client` with `WWW-Authenticate: Basic`. The token endpoint accepts only
  form bodies (a JSON body is 415).
- **The metadata lists only what is offered.** The plugin's
  `advertisedMetadata` narrows the client authentication methods to
  `client_secret_basic`. The library has no option for the rest, so the route
  removes the entries for introspection and revocation (both closed, see C1),
  the signing algorithms for client assertions, DPoP (the API accepts bearer
  tokens only, and the token endpoint ignores a proof on the client credentials
  grant) and front- and back-channel logout. What remains: `issuer`,
  `authorization_endpoint`, `token_endpoint`, `jwks_uri`, `scopes_supported`,
  `response_types_supported` (`code`), `response_modes_supported` (`query`),
  `grant_types_supported` (the two grants), `token_endpoint_auth_methods_supported`,
  `code_challenge_methods_supported` (`S256`) and
  `authorization_response_iss_parameter_supported`. The flow test compares the
  whole document, so a key an upgrade adds fails it.
- **More provider routes are closed than C1 first listed**: introspection,
  revocation, the continue and consent steps, pushed authorization requests and
  the library's own discovery document under the base path. C1 lists them and
  why. Partners cannot revoke a token; it expires after an hour, and the
  per-request check on the app and the connection ends access at once.
- **A request for a new sign-in is refused** with `login_required`
  (`prompt=login`, `prompt=create`, `max_age`); `prompt=none` ends with
  `interaction_required`. The Connect guide lists both.
- **Unexpected errors in the auth handler** are thrown to `handleAuthRequest`
  (`onAPIError.throw`), logged by class and code and answered with an empty
  500. Better Auth's own log lines go through a redacting logger on every
  instance, with or without the provider.
- **The token response carries `expires_at`** (seconds since the epoch) next to
  `expires_in`.
- **Redirects back to the app carry `iss`** (RFC 9207). Declining adds
  `error_description=User denied access` to `error=access_denied`.
- **`scope` is optional in both grants.** Left out, the request asks for the app's
  whole ceiling.
- **Limits the spec did not list, now pinned:** the token endpoint accepts 20
  requests a minute per IP address (429 with `X-Retry-After` above that), the
  authorize endpoint 30; an authorization code and the signed connect query are
  valid for 10 minutes. These were the library's defaults and are now set in our
  code (section 4), so an upgrade cannot change them. The two lifetimes are
  constants in the contract, which the docs test compares with the Connect
  guide; the flow test checks that the handler enforces all four.
- **A suspended or deleted app is refused at the connection step** (see B1), after
  the per-app rate limit and the connection header.
- **Login codes are stored encrypted, not hashed**, so a repeated request can
  re-send the code that is still valid (`resendStrategy: "reuse"`). Section 4 is
  corrected.
- **503 means the database cannot be reached.** Signing keys that cannot be
  decrypted are not a 503: see "Rotating `BETTER_AUTH_SECRET`" in section 12.

## 11. Order of work

```
Tonight      A0   A1 ──────┐                 B1 ─────────┐          D1        E1
                           │                             │           │
Saturday     A2          C1 (flow test)      B2 (after #506)         │
              │           │                   └──── B3 ──┤          D2
Sunday       A3 prep     C2 ───────────── C3 ────────────┘
```

| Package | Depends on | Can run alongside |
| --- | --- | --- |
| A0 | nothing | everything; merge it first |
| A1 | nothing | B1, D1, E1 |
| A2 | A1 | C1, B2, B3, D2 |
| A3 (M2) | A2 deployed and settled | anything |
| C1 | A1 | A2, B2, B3 |
| C2 | C1, A2 | C3, D2 |
| C3 | C1, B3 | C2 |
| B1 | nothing | A1, D1, E1 |
| B2 | B1, #506 merged | A2, C1 |
| B3 | B1, B2 | A2, C1 |
| D1 | nothing | everything |
| D2 | D1, B1 | everything |
| E1 | nothing | everything |

Each work package is one pull request. A2 and C1 stack on A1; C2 and C3 stack on C1.

Files that several packages touch, and who goes first:

- **Migrations and the journal:** A1, C1, E1 and M2 each add one. They are numbered
  in the order they merge. A branch that merges later rebases and regenerates its
  migration and snapshot; it never edits a merged one.
- **`pnpm-workspace.yaml`, the lockfile, the root `test` script, CI:** A1 adds the
  emails package, B1 adds `effect` and the contract package, B3 adds the runtime
  package, D1 changes the docs app. Rebase onto `main` before merging; regenerate the
  lockfile, never merge it by hand.
- **`proxy.ts`:** only A2.
- **The safe-action client:** A0 adds the staff middleware; C2 uses it.
- **`next.config.mjs`:** only B3.
- **`runtime.ts`:** A1 creates it, C1 adds the provider behind its switch.

## 12. What only the founder can do

| When | Action |
| --- | --- |
| Before B2 | Merge #506 |
| Before A2 merges | Account and verified sender domain at the mail provider; the five auth variables and `AUTH_EMAIL_REPLY_TO` in Vercel; pre-flight queries; rehearsal on a copy of production; M1 applied in production, together with the migrations of C1 and E1 when the packages land as one merge (cutover step 2) |
| A2 | Choose the cutover hour; announce the logout; merge, then promote the deployment in Vercel |
| Before D1 ships | Vercel project for `apps/docs`, the docs domain, remove the Mintlify GitHub app |
| Before B and C are switched on | DNS for the `api.` host; `API_V1_ENABLED` and `OAUTH_PROVIDER_ENABLED` in Production only, never in Preview; the alerts below |
| Before the first partner | The decisions in section 13; the partner terms below, accepted by the partner; a log drain that keeps request log lines for 180 days (decision 25); the privacy statement |
| After | Close #450 and #458 |

**Switched on, 20 December 2026.** `api.nationaalwatersportdiploma.nl` points at
the web project and `api.nwd.nl` redirects to it; both switches are set in
Production only; the docs are at `developers.nationaalwatersportdiploma.nl`. A
round trip in production with a test app passed: a client credentials token and
the documented refusals at the token endpoint; the API's refusals without a
token, without a connection and with an unknown one; connecting a school, the
code exchange and a refused replay; `/v1/connection`; `/v1/certificates` with
paging and with each set of scopes; a disconnect, refused from the next request;
and a suspended app, refused at the token endpoint and at the authorize
endpoint. Not exercised in production: a token issued before a suspension, which
the flow test covers. The test app was left suspended. Still open from the
table: the alerts, and removing the Mintlify GitHub app.

Emergency stops, in order of reach: suspend one app on the staff page; disconnect one
connection in settings; unset `API_V1_ENABLED`; unset `OAUTH_PROVIDER_ENABLED`. The
first two take effect on the next request. The two switches are environment
variables, and Vercel applies a changed variable only to deployments made after the
change (https://vercel.com/docs/environment-variables): removing one in the dashboard
changes nothing until production is deployed again. To pull a switch:

1. In the Vercel project settings, remove the variable from Production, or set it to
   anything other than `1` or `true` (the two values that turn a switch on).
2. Redeploy: on the Deployments page, open the menu of the current production
   deployment and choose Redeploy. The new deployment reads the changed variable.
3. Once the new deployment serves production, confirm the stop. With
   `API_V1_ENABLED` off, every `/v1` path answers 404 before any other check.
   Probe a route that needs a token, without one:
   `https://api.nationaalwatersportdiploma.nl/v1/connection` answers 404
   `not_found` once the switch is off and 401 `unauthorized` while it is still
   on. Both answers carry `Cache-Control: private, no-store`, so no cache can
   show an old one. Do not probe with `/v1/openapi.json`: it is sent with
   `public, max-age=300`, so a cache can show the old 200 for five minutes. With
   `OAUTH_PROVIDER_ENABLED` off, `https://www.nationaalwatersportdiploma.nl/api/auth/jwks`
   and `/.well-known/oauth-authorization-server/api/auth` answer 404, `/koppelen`
   shows the not-found page, and every API route that needs a token answers 401
   whatever token is sent, so no app can read data even while `API_V1_ENABLED` is
   still on. The OpenAPI document needs no token and still answers 200.

**Alerts.** Each is one line in the function logs. The JSON lines are matched on
`event`; the auth handler's line, which is not JSON, on its text:

| `event` or text | Written by | Means |
| --- | --- | --- |
| `auth_otp_email_failed` | `packages/core/src/auth/email.ts`, error level | A login code email could not be sent. The user still sees success and waits for a code that never comes |
| `limiter_degraded` | `packages/api/src/limiter.ts`, warning level, `component: "api-v1"`, `reason: "timeout"` or `"store_error"` | Redis did not answer; the API counts per instance, which is close to no limit. At most once a minute per instance |
| `api_internal_error` | `packages/api/src/pipeline.ts`, error level | A 500 from the API |
| `[Better Auth] request failed` | `handleAuthRequest` in `packages/core/src/auth/runtime.ts`, error level, followed by the error's class and, for a database error, its SQLSTATE `code` | A 500 from `/api/auth`: login, connect or the token endpoint. With `code` the database failed; without it, look for a bug. Never carries the error's message |

**Rotating `BETTER_AUTH_SECRET`.** Never change it on its own. The private signing
keys in `better_auth.jwks` are stored encrypted with it, and the jwt() plugin keeps
signing with the newest unexpired key. After a change that key cannot be decrypted:
the token endpoint answers 500 with an empty body, so no app gets a new token. The
public keys are stored in plain text, so the API keeps accepting tokens already
issued until they expire, then refuses everyone with 401. The API does not answer
503 for this.

The safe order:

1. Deploy with the new `BETTER_AUTH_SECRET`. From now until step 2 the token
   endpoint answers 500; apps keep working with the tokens they hold.
2. As soon as the old deployment no longer serves requests, mark the existing keys
   expired: `UPDATE better_auth.jwks SET expires_at = now() WHERE expires_at IS
   NULL OR expires_at > now()`. Do not delete them. Not before the old deployment
   is gone: an old instance would create a new key encrypted with the old secret.
3. The next token request finds no live key and creates one encrypted with the new
   secret. Expired keys stay in the published key set for the plugin's grace period
   (30 days), so tokens signed before the change keep verifying until they expire.
   The API's cached key set fetches the new key id the first time it sees it.
4. Confirm in the function logs that `/api/auth/oauth2/token` answers 200 again.
   If it still answers 500, a key was created with the old secret after step 2:
   run the `UPDATE` again.

No automated test covers this order. Rehearse it on a copy of the database before
the first rotation in production: with the old key expired, a new token must be
issued and both the old and the new token must verify. Other effects of a new
secret: every login session ends, and login codes and connect requests in flight
stop working. Partner
client secrets are hashed without it and are not affected. The library's versioned
`BETTER_AUTH_SECRETS` is not used: `/koppelen` verifies the signed query with
`BETTER_AUTH_SECRET` directly (`getAuthSecret`), so setting `BETTER_AUTH_SECRETS`
without a matching `BETTER_AUTH_SECRET` would break connecting.

### Partner terms

Decision 24. Staff create an app only after the partner has accepted these terms in
writing. v1 records the acceptance outside the system. The Personal data guide
already asks for most of this; the terms make it binding. Each term is one that
large platforms put on the apps they admit, named in the last column.

| Term | Says | Also at |
| --- | --- | --- |
| Purpose | Data from the API is used only to provide the partner's service to the school that connected the app | Stripe's apps agreement, §9(c); Shopify's requirements for protected customer data, level 1 |
| Minimum | The app asks for the scopes its service needs and stores the fields it uses, and no more | Shopify's API terms, 2.3.14 |
| No passing on | No selling. No handing to others, except to the partner's own service providers under the same terms, or where the law requires it | Stripe, §9(d) and (g); Google's API Services User Data Policy |
| Privacy policy | The partner has one that covers this data, and schools can read it | Shopify's API terms; Stripe, §9(b); Google |
| Security | Encrypted in transit and at rest. The client secret, tokens and stored certificates stay on the partner's servers | Shopify, level 1; Stripe, §9(i) |
| Deletion | A school's data is deleted within 30 days after the school disconnects the app or NWD ends the app's access, unless the law requires keeping it | Shopify: 30 days after an uninstall |
| Breach | The partner tells NWD within 72 hours of noticing a breach that involves this data, and the schools concerned as its agreement with them requires | Stripe, §11: 72 hours |
| Suspension | NWD can suspend the app at once, and a school can disconnect it at any time | Built: the staff page and the school's settings |

Most holders are minors. None of these platforms has separate terms for minors'
data, and these terms have none either: the purpose term rules out any use that is
not the school's service, and the API keeps a holder's name and date of birth behind
their own scope.

Whoever handles privacy for the association still has to check the roles in
decision 24 and these terms (section 13).

## 13. Decisions needed

None of these blocks building. Each has a default that the code uses.

| # | Question | Default | Needed by |
| --- | --- | --- | --- |
| 1 | Issuer, API host and audience (section 4) | As listed | First partner credentials |
| 3 | Error fields in camelCase (`docUrl`, `requestId`), like the resources? | camelCase | Before B1 merges |
| 4 | Does whoever handles privacy for the association confirm the roles in decision 24 and the partner terms (section 12)? | As written there | First partner |
| 5 | Does a school approve all requested scopes or a subset? | All or nothing in v1 | Before C2 merges |

## 14. Kept open for later

The [public API roadmap](public-api-roadmap.md) covers certificate contents,
the programme catalogue and the distinction between achievements and progress.

- **Log in with NWD.** Add `openid`, `email`, `profile` to the provider's scopes and
  serve OpenID discovery. `postLogin.shouldRedirect` then also returns false for
  requests that ask for no API scope. The subject is the account id and is the same
  for every app, which is the library's default.
- **Person sharing.** Recorded on `person_location_link.permission_level`; data
  flows over the school's connection. No table in this build stands in its way.
- **Write access.** New scopes on the same connection. #458's idempotency design
  (`ON CONFLICT … DO UPDATE … RETURNING` on an external reference, ownership per
  app) carries over, with `api_app.id` where it used the OAuth client id.
- **Apps owned by a location.** `api_app.owner_type = 'location'` and one connection
  created with the app. Retire `token`, `token_usage` and `token_privilege` then.
- **Former person ids.** Needs E1 first.
- **A change feed** for certificates, if re-reading the window stops being enough.

<!-- cspell:ignore Mintlify -->

## 15. Certificate contents and the programme catalogue

Design for review, 20 December 2026. This extends section 7. The
[roadmap](public-api-roadmap.md) explains the learning model and later work.
NWD approves access to all Dutch *eisomschrijvingen* in published curricula for
approved partners. The website keeps its existing access rules.

### 15.1 What a partner can show

[1EdTech Open Badges](https://www.imsglobal.org/spec/ob/v3p0) separates an
achievement definition from an individual award. [Square line items](https://developer.squareup.com/reference/square/objects/OrderLineItem)
refer to a catalogue version that clients can [retrieve later](https://developer.squareup.com/reference/square/catalog-api/retrieve-catalog-object).
Use the same distinction here. Follow Google's [Get](https://google.aip.dev/131)
and [List](https://google.aip.dev/132) conventions for discovery and lookup,
with the existing v1 JSON and pagination conventions.

| Partner question | Operation | Authoritative value |
| --- | --- | --- |
| Which modules are on this diploma? | `GET /v1/certificates` | Each certificate's own `curriculumId` and `moduleIds` |
| What did those modules mean at that level? | `GET /v1/curricula/{id}` | The referenced revision, even after replacement |
| What can someone learn today? | `GET /v1/programs?course=kielboot-jeugd` | Current curriculum for each programme in the course |

Resolve each distinct curriculum once per sync across all schools. A revision
identifies the content used for issuance. Corrections to shared titles or text
may appear on subsequent reads. A verbatim historical record would require
storing snapshots at issuance.

#### Read curricula in batches

For one measured school season, 10 certificate pages, 64 individual
curriculum reads and one connection read took 75 requests. With
`GET /v1/curricula?ids=<uuid>,<uuid>,…`, two curriculum batches bring
the total to 13. Batch reads avoid repeating Dutch text on every certificate.

The collection filter omits unknown and unpublished IDs so clients can
show the diplomas whose revisions are available. An all-or-nothing response
as specified in [Google AIP-231](https://google.aip.dev/231) would prevent
clients from using the matching revisions in the same response. Each
available revision appears once. Match items by ID. Result order is unspecified.

The cap is 50 submitted IDs, half the 100-item list page limit. The largest
of the 64 sampled revisions was 21 KB. Fifty revisions at that size would
be about 1.05 MB, around a quarter of the
[Vercel Functions response limit](https://vercel.com/docs/functions/limitations#response-body-size)
of 4.5 MB. This sample covers one school season. It does not establish a
catalogue-wide maximum. Raising the cap preserves existing requests.
Lowering it would break requests that already use larger batches.

The `ids` parameter is required today and `nextCursor` is always null
when it is supplied. The response schema allows a string cursor so we
can later make `ids` optional and page an unfiltered collection while
preserving the behavior of existing filtered requests.

### 15.2 Access and consent

**Decided.** Every catalogue read requires an app token and a live
`NWD-Connection` belonging to the app. Registration alone must never unlock
the catalogue, including after self-service registration becomes possible.
Use the same admission policy as `GET /v1/connection`, with no additional
scope. A valid connection unlocks the complete published NWD catalogue,
regardless of local offerings. Revoking the last connection ends catalogue
access. Revocation cannot recall copies already downloaded.

Keep the existing admission order, logging, rate limits and private, no-store
responses. Use effective scopes after intersecting app, token and school
permissions. A holder-only connection can read the catalogue, even though
it cannot list certificates. Include this case in consent and API tests.

| Effective scopes | Certificate list | Catalogue with a live connection |
| --- | --- | --- |
| Missing `certificates:read` | 403 | Full |
| `certificates:read` | Includes curriculum ID, module IDs and holder ID | Full |
| Both existing scopes | Also includes holder details and certificate number | Full |

The modules form part of the issued diploma and are already visible via
its share link (section 10). Include them on both certificate variants.
This gives existing grants structured bulk access without a new permission
or renewed consent. Matching-only integrations also receive the
IDs. They can discard them. Backfill by repeating the initial sync because
adding fields leaves issue dates unchanged.

Update the [shared access text](../../apps/web/src/lib/api-scope-labels.ts)
on the connect and settings screens. Show the catalogue sentence for every
connection. Use the diploma sentence only with the base scope and retain
the name and birth date clause when both scopes apply. Mention the certificate
number with those fields.

- “Met deze koppeling kan de app de volledige NWD-diplomalijn bekijken,
  inclusief de eisomschrijvingen.”
- “De app kan de uitgegeven diploma's van deze locatie inzien, inclusief
  de behaalde modules op elk diploma.”
- With only the holder scope, say “De app kan geen diploma's of gegevens
  van diplomahouders inzien.” Remove the old claim of no data access.

### 15.3 Curriculum detail

`GET /v1/curricula/{id}` returns one object directly. UUIDs are NWD IDs.
A published curriculum has a non-null `startedAt` at or before database
statement time and is not soft-deleted. Exclude deleted catalogue entries
and links. Supersession alone never hides an older curriculum. A revision
label is opaque and unique only within its programme.

| Field | Wire value |
| --- | --- |
| `id`, `revision`, `startedAt` | Curriculum UUID, string label, v1 UTC timestamp |
| `program` | Programme summary from section 15.5, without `curriculumId` |
| `gearTypes` | Array of existing gear summaries for this revision, ordered by handle |
| `modules` | Array of modules in display order |
| Module | `id` (shared module UUID), `title`, `classification` (`core` or `elective`), `competencies` |
| Competency | `id` (curriculum competency UUID), `title`, `type` (`knowledge` or `skill`), `requirement` (Dutch string or null) |

Match the [curriculum model](../../packages/core/src/models/curriculum/curriculum.ts).
Order modules and their competencies by ascending weight, breaking ties by
handle. Use the existing title fallback to handle. Keep missing requirements
as null. The competency ID identifies this occurrence and its requirement.
The same shared module can have different requirements and classifications
across curricula. A module is core when every competency is required. Flag
empty modules and mixed flags on published and scheduled revisions in
the data check before release. Exclude drafts and deleted catalogue entries
from editorial checks. Separately flag deleted revisions or ancestors that
manual issuance or imports can still select, and stale module or
competency links still selectable for issuance. Repeat the check when
publishing or editing curricula. Core means
recommended, with no implied prerequisite.

Match the declared single path segment before authentication. Preserve
unknown-route 404s for extra segments and unsupported methods. Validate the
UUID after admission and before query validation. This order applies to
well-encoded URLs. Routing can reject invalid percent encoding before
the request reaches the API. A malformed
ID gets 400 `validation_failed` with detail path `path.id`. An unknown, deleted, draft
or future ID gets the same 404 `not_found` after admission. Include the
usual rate headers on admitted errors. Log the operation name. Test an
invalid token plus malformed ID (401), an inactive connection plus malformed
ID (403) and a valid request for a superseded revision (200).

### 15.4 Certificate contents

Keep existing filters, cursor encoding, visibility, withdrawal and school
boundaries. Read the curriculum from the certificate's student curriculum.
Match the [online diploma](../../apps/web/src/app/(certificate)/diploma/[id]/_components/template.tsx)
and [certificate lookup](../../packages/core/src/models/certificate/certificate.ts).
Select distinct modules through completed competencies linked to **both**
that certificate and that student curriculum, within that revision. Return
UUIDs in curriculum display order. Preserve links on the original diploma
through a profile merge. Never union by holder, course or boat.

[Issuance](../../apps/web/src/lib/nwd.ts) can record only newly proven
competencies. One linked competency suffices to display the module. Its
definition explains the full module. Partners cannot infer which individual
competencies were assessed that day. A genuinely empty diploma returns
`moduleIds: []`. Use one bounded query for the page or a batched
lookup over its IDs. Keep completion joins out of
the base pagination and the existing export shape.

At issuance, check submitted competencies against the enrolment, published
revision and live module and competency links inside the issuing transaction.
The release check cannot account for forms left open across catalogue edits,
changes to a school's offerings or awards withdrawn and reissued later.
Reject a stale selection as a whole. A superseded published revision remains valid.

Before rollout, check visible certificates for unpublished or deleted
revisions, links outside the revision and missing module definitions.
Resolve these before release. Never silently omit a
certificate, substitute today's revision or disclose a draft. If a broken
reference appears at runtime, fail the affected page with the existing generic
500 and log the invariant failure. Unaffected pages remain available.

### 15.5 Programme discovery

`GET /v1/programs` returns `{ items, nextCursor }`. Each item contains a
programme summary plus `curriculumId`. The summary contains `id` (programme
UUID), `course`, `discipline`, `categories`, `degree` and `isConsumer`.
Reuse certificate shapes, category ordering and degree rank. Use the
programme ID as the key. The database does not guarantee a unique course
and degree pair.

Include every programme with a published curriculum. Select the greatest
`(startedAt, id)` per programme among published revisions, resolving equal
start times deterministically. Keep the current ID out of the historical
detail response. Use the [consumer page's rule](../../apps/web/src/app/(public)/diplomalijn/consument/disciplines/[discipline]/[course]/page.tsx)
for `isConsumer` (rank up to 4, the end of the consumer line). Keep this
rule on the server so partners need no knowledge of instructor ranks.

Optional `course` is an exact, case-sensitive, non-empty course handle.
An unknown handle yields an empty page. Reuse section 7's page limits.
Order by course UUID, degree rank, then programme UUID, ascending. Carry
that tuple in an opaque cursor bound to this operation and course filter.
Reject malformed, cross-operation or mismatched cursors with 400. Allow a
changed limit. Like certificates, pages reflect live reads. Refresh the
list on each sync to pick up revision changes.

For a consumer screen, show other options in the same programme and the
next higher available consumer rank in the course. Check suitable gear on
the target revision. At the end of the line there may be no higher consumer
level. A catalogue cannot establish a school's offering, individual
eligibility or remaining modules. Keep these decisions out of v1.

### 15.6 Worked acceptance case

Use synthetic IDs and the same holder, school, boat and Kielboot Jeugd
level 3 curriculum for both diplomas. These are selected fields from the
certificate page, with the older diploma first.

```json
{
  "items": [
    {
      "id": "00000000-0000-4000-8000-000000000001",
      "curriculumId": "00000000-0000-4000-8000-000000000010",
      "moduleIds": [
        "00000000-0000-4000-8000-000000000021",
        "00000000-0000-4000-8000-000000000022"
      ]
    },
    {
      "id": "00000000-0000-4000-8000-000000000002",
      "curriculumId": "00000000-0000-4000-8000-000000000010",
      "moduleIds": ["00000000-0000-4000-8000-000000000023"]
    }
  ],
  "nextCursor": null
}
```

1. Fetch curriculum ending in `010` once. Match modules by UUID. The first
   diploma shows Basis and Handeling. The second shows Wedstrijdzeilen
   alone, even if part of its evidence predates the second diploma.
2. Publish a new level 3 revision ending in `011`. The programme list now
   points there. Both diplomas still resolve against `010`. A scheduled
   future revision must leave all three reads unchanged.
3. In the [consumer module overview](https://www.nationaalwatersportdiploma.nl/diplomalijn/consument/disciplines/kielboot/kielboot-jeugd),
   Wedstrijdzeilen is elective at level 3 and core at level 4. Resolve
   the same module ID in each curriculum and render the respective
   classification and requirements. Do not mark level 4 as earned.
4. Repeat with the holder scope removed. Both diplomas still render.
   Connect a different school. Its catalogue matches and its certificate
   list excludes both awards. Disconnect it and verify both catalogue
   operations reject its former connection.

### 15.7 Delivery and release

These letters describe the new [GitHub stack](https://docs.github.com/en/pull-requests/reference/stacked-prs-cli-commands).
They are independent of the original tracks in section 1. Each PR targets
its predecessor, beginning with A against main. Keep contract, handler,
generated OpenAPI and tests for each operation in the same PR so every
intermediate revision builds.

| PR | Deliverable | Evidence before moving on |
| --- | --- | --- |
| A | Roadmap and section 15 | Review the worked case, access matrix and failure behaviour |
| B | School consent, scope descriptions and export compatibility fixtures | Both scopes, base alone and holder alone render accurately. Existing export still validates with its strict original schema |
| C | Curriculum lookup, shared publication rule, path handling and error docs | Test admission order, detail shape, historical reads, deleted records, unavailable IDs, null text, ties and rate headers |
| D | Required certificate references, completion index and partner backfill guide | Compare with individual diplomas after a merge, test duplicates, empty awards, school isolation, visibility, withdrawals, both variants and unchanged export |
| E | Programme list, course filter, partner walkthrough and end-to-end tests | Run section 15.6 plus cursor mismatch, equal ranks, consumer boundary, empty course, last page and revision rollover |

Use isolated test data for the stack. Include a read-only consistency check
in D for the release operator. Run [the check](../../packages/scripts/src/check-certificate-modules.sql)
standalone with error handling enabled (`psql -X -v ON_ERROR_STOP=1`).
It uses [PostgreSQL's row security setting](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
to fail if policies would filter the results. Hold production rollout until
all three queries succeed and return no rows on the target data. They
cover issued diplomas, editorial consistency and issuance risks. The last
query distinguishes manual selection (including imports that do not
require a matching school offering) from pending cohort allocations,
which retain the assigned revision after a replacement starts.

Pause diploma issuance and curriculum edits, including imports, and drain
in-flight writes before the final check. Keep writes paused through cutover
until all writers use the new award validation. If the check fails, abort
the rollout and repeat the check after corrections. Stage the consent text
and routes together so the wording matches the deployed behaviour.

Apply migrations 0048 and 0049 by hand before the certificate fields go
live. The module lookup joins on certificate ID alone to detect mismatched
student curriculum IDs. The primary key starts with the student curriculum ID. A
production plan for a full v1 page repeated the index scan for every
certificate, so 0048 indexes `student_completed_competency(certificate_id)`
including merge duplicates. 0049 is the standard row-level security step.

Schedule this during low write activity. The transactional
[PostgreSQL index build](https://www.postgresql.org/docs/current/sql-createindex.html)
allows reads and blocks writes to the completion table until commit.
Use the same five-second lock timeout as C1. It bounds lock acquisition
only. A concurrent build would require a separate nontransactional procedure.
The index is compatible with the previous app and can stay on rollback.
Production promotion remains manual.
