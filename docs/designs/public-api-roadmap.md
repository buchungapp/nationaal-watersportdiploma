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

## Delivery

[Section 15 of the build spec](public-api-and-oauth-provider.md#15-certificate-contents-and-the-programme-catalogue)
owns the contract, access rules, examples and acceptance tests for priorities
1 and 2. The curriculum lookup comes before certificate references so partners
can resolve every reference as soon as it appears.
