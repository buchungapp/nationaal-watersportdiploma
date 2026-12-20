# NWD public API roadmap

As of 20 December 2026, the next work covers **certificate contents** and the
**programme catalogue**. The later priorities are proposals. Record agreed
endpoint and permission decisions in the [v1 build spec](public-api-and-oauth-provider.md)
before implementing them.

## What partners should be able to show

| Priority | Question | What the API should provide | Status |
| --- | --- | --- | --- |
| 1. Certificate contents | What did this school award on this diploma? | The modules on that certificate, the boat or gear used and a reference to the exact curriculum behind it. | Next |
| 2. Programme catalogue | What does each module mean, and what else could I learn? | Current programmes by course and level, suitable gear types, and published curriculum revisions with modules, competencies and the full Dutch requirements. | Next |
| 3. Accumulated achievements | What have I earned across diplomas and schools? | A personal overview by curriculum and gear type, with the supporting certificates. Cross-school history depends on the person's approval to share it. | Later, with person sharing |
| 4. Ongoing courses | What has my instructor shared with me so far? | A separate view of progress in a cohort, subject to explicit permission, the course access period and the instructor's sharing cutoff. | Later, if a partner needs it |

**Decision on curriculum content.** NWD-approved partners may read all
*eisomschrijvingen* in published curricula, including requirements for modules
that nobody at the connected school has earned. The public website keeps its
current access rules. A school connection still gives access only to diplomas
that school issued, once visible and until withdrawn.

## What the distinctions mean

The [NWD profile](https://www.nationaalwatersportdiploma.nl/help/artikel/nwd-diplomas-opleidingen-en-cursussen-in-jouw-profiel)
separates *Behaalde diploma's*, *Opleidingen* and *Lopende cursussen*. Partners
should be able to preserve those distinctions.

- A diploma can recognise a single completed module. The same person can earn
  another diploma for additional modules in the same programme and boat. Each
  diploma keeps its own contents. A module earned on a different boat is a
  distinct achievement.
- A programme combines a course and a level. Its curriculum records the content
  for a particular revision. Use the curriculum ID to retrieve it. Several
  programmes can share a [revision label](jachtzeilen-2601-import.md).
- The curriculum determines which modules are *kern* or *keuze* and what each
  competency requires. In [Kielboot Jeugd](https://www.nationaalwatersportdiploma.nl/diplomalijn/consument/disciplines/kielboot/kielboot-jeugd),
  Wedstrijdzeilen is elective at level 3 and core at level 4. Display a diploma
  against its own curriculum even after a new revision takes effect.
- [NWD recommends core modules](https://www.nationaalwatersportdiploma.nl/help/artikel/hoe-is-de-diplomalijn-van-het-nwd-opgebouwd)
  and allows learners to advance without completing every one. A catalogue can
  show options at the same or a higher level. Placement is a decision for the
  learner and instructor. A school's actual offering also depends on local
  conditions and available equipment.
- A module absent from one school's certificates may have been earned elsewhere,
  skipped by choice or unavailable. A missing award tells us nothing about work
  in progress. Keep personal eligibility, a list of outstanding modules and live
  progress outside priorities 1 and 2.

## How to tell the first release works

A partner can display each of two successive diplomas for the same learner,
programme and boat, explain the modules on each using the correct requirements,
and show today's learning options alongside them. A curriculum change leaves
both diplomas linked to their original content. This works without reading
another school's awards, identifying the holder by name or consulting cohort
progress.

## Future self-service app registration

Today [NWD registers apps by hand](../../apps/docs/content/docs/api/index.mdx#ask-for-access).
The proposed direction follows [GitHub's app registration model](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app).
Let individual developers, including hobbyists without a company, and
organizations register apps without waiting for manual approval from NWD.

1. Sign in to the developer portal with an existing NWD account and choose
   **My applications → Create application**.
2. Provide the owner, contact email, app name, description, website,
   privacy policy URL and OAuth redirect URLs.
3. Select the permissions the app needs and accept the developer terms.
4. Receive a client ID and, for a confidential server-side app, a client
   secret. Manage the app and its credentials in the developer portal.

Keep registration, permission review and data authorization separate.
Registration alone grants no access to school data, personal records or
the published catalogue. A live school connection remains necessary for
catalogue access. The grants below determine whose data the app can use.

Self-service removes routine registration work for NWD. Before launch,
decide which sensitive permissions, if any, need additional NWD review
before an app can request them. NWD retains the ability to suspend apps
that violate the developer terms.

## Future access models

Use one app registration and distinguish who authorizes each operation.
Only the first model is available today. The others are agreed directions
for later work, outside priorities 1 and 2.

| Example | Location approval | Individual authorization | What the app can do |
| --- | --- | --- | --- |
| School integration | Yes | No | Synchronize certificates in the background for the connected location. |
| Personal sailing logbook | No | Yes | Read the selected profile's own diplomas across schools. Decide how to handle managed profiles before launch. |
| Alternative cohort interface | Yes | Yes | Let an instructor work with students and record progress within their current NWD permissions. |

Personal access is separate from sharing data with a school through its
connection. It grants no general access to the school or published catalogue.

### How a location would approve a cohort app

1. The developer registers the app with NWD once. Offer **Connect to NWD**
   in the app's location settings. An instructor without approval can share
   a link to that setup page with a location administrator.
2. Reuse the [school connection flow](../../apps/docs/content/docs/api/connect.mdx).
   When the administrator starts setup, the app creates a fresh OAuth request
   with PKCE and state. NWD shows the app and requested permissions. The
   administrator chooses a location and approves once for that location.
3. After the callback, the app verifies state, exchanges the code and stores
   the connection ID. Use `GET /v1/connection` to confirm which location
   approved before linking it to the correct school account in the app.
4. Each instructor signs in with NWD and authorizes the app to act on their
   behalf. The administrator need not approve each instructor separately.

Follow [GitHub's model for apps acting on behalf of users](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user).
For each delegated request, enforce the app's allowed permissions, the live
location grant, the individual's grant and their current NWD rights together.
Share the authorization rules with the NWD dashboard, including cohort
assignment and access periods. Record both the person and app on writes.
Removing an instructor's access or disconnecting the app must take effect
on the next request.

Location approval alone must never let a background process exercise
instructor permissions. Today's API accepts only app tokens. Specify
delegated tokens, permissions, revocation and progress writes before
opening cohort access.

## Developer testing options

<!-- cspell:ignore Xero -->

Today the API uses live data. The proposed first step alongside self-service
registration is a **demo school**. A developer should be able to build a
read-only integration before a real school agrees to connect.

[Clever gives each development app a demo district](https://dev.clever.com/docs/sync-testing).
[The demo company in Xero](https://developer.xero.com/faq/getting-started)
supports API calls. [Amazon distinguishes static and dynamic sandboxes](https://developer-docs.amazon.com/sp-api/docs/the-selling-partner-api-sandbox).
Borrow the school experience and start with fixed data while the API is
read-only. These precedents describe developer experiences. The storage
options below are NWD's own design choices.

### Proposed first version

- Offer each app its own demo connection. Share one immutable, versioned
  dataset of fictional students, certificates, programmes, modules and
  requirements. Include successive awards, superseded revisions and
  enough records to exercise pagination. Keep the real catalogue behind
  a live school connection.
- Let the developer approve or decline their own demo school through the
  OAuth flow with PKCE, then disconnect and reconnect. Keep grants and
  revocation independent per app. Give the developer no real school role.
- Reuse the API host, request handlers and scope checks. Select the data
  source from the verified connection. A demo request must never fall
  back to live data, even when given a real curriculum ID. The current
  `api_connection` requires a real location. Specify how to represent
  demo grants before building this, keeping fictional records out of the
  national registry.
- Initially favour the same app credentials and a distinct
  `NWD-Connection` ID. This simplifies onboarding. Once a real school
  connects, those credentials can also access live data with its connection
  ID. Label demo connections clearly and offer separate development
  registrations for teams that need credentials restricted to testing.
  Revisit separate test credentials before allowing writes.

Check that integrations can page through diplomas, resolve awarded modules
against the right revision, handle withheld holder details and observe
revocation. Run the same contract checks against synthetic and database
responses to catch drift. Keep PostgreSQL integration tests for query
correctness and business rules.

### Storage and isolation trade-offs

| Option | Benefit | Cost or reason to reconsider |
| --- | --- | --- |
| Shared synthetic data, per-app grants | No extra deployment, database or educational records. Deterministic tests. | Fixtures can drift. They cannot demonstrate persistent changes in the dashboard. |
| Ordinary test location in production tables | Reuses existing school workflows. | People, student records and curricula span schools. A location flag alone cannot isolate public diploma verification, profile merges or reporting. |
| Sandbox ID on business records | Supports persistent data in shared tables. | Requires consistent isolation across relationships, queries, jobs and exports throughout the registry. |
| Separate PostgreSQL schema | Reuses the deployment and database. A schema per sandbox makes independent resets possible. | Requires restricted roles and migrations that keep foreign keys inside the sandbox. A shared test schema still needs isolation between developers. |
| Separate database, shared application | Keeps the registry separate and can reuse the existing core queries. | Adds provisioning, migrations and connection pools. Verify hosting support and prevent fallback to production. |
| Separate deployment and database | Allows independent configuration of authentication, jobs and outbound services. | Highest operational burden. Consider it if shared infrastructure cannot reliably contain side effects. |

### When to revisit

Reopen storage and credential decisions when a developer needs to record
progress, switch instructors and verify the resulting state in the NWD
dashboard. At that point use the actual core business rules with isolated
storage. Compare [Shopify's generated development data](https://shopify.dev/docs/apps/build/stores/generated-test-data)
and [Stripe's independent sandboxes](https://docs.stripe.com/sandboxes).
Require synthetic identities, repeatable resets, isolation between apps,
and controls that prevent real messages or official diplomas. Choose the
storage model after testing migration and reset costs.

## Delivery

[Section 15 of the build spec](public-api-and-oauth-provider.md#15-certificate-contents-and-the-programme-catalogue)
owns the contract, access rules, examples and acceptance tests for priorities
1 and 2. The curriculum lookup comes before certificate references so partners
can resolve every reference as soon as it appears.
