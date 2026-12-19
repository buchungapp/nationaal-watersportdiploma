import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { schema as s } from "@nawadi/db";
import { sql } from "drizzle-orm";
import { ZodError } from "zod";
import { useQuery, withTestTransaction } from "../../contexts/index.ts";
import {
  type IssuedCertificateRow,
  listIssued,
  toIssuedCertificate,
} from "./issued.ts";

// ---------------------------------------------------------------------------
// Fixtures

async function createFixture() {
  const query = useQuery();
  const ids = {
    location: randomUUID(),
    otherLocation: randomUUID(),
    person: randomUUID(),
    discipline: randomUUID(),
    course: randomUUID(),
    degree: randomUUID(),
    program: randomUUID(),
    curriculum: randomUUID(),
    gearType: randomUUID(),
    studentCurriculum: randomUUID(),
  };

  await query.insert(s.location).values([
    { id: ids.location, handle: "issued-school", name: " Issued School " },
    { id: ids.otherLocation, handle: "other-school" },
  ]);
  await query.insert(s.person).values({
    id: ids.person,
    firstName: " Fixture ",
    lastNamePrefix: " ",
    lastName: "Holder",
    dateOfBirth: "2015-04-03",
  });
  await query.insert(s.discipline).values({
    id: ids.discipline,
    handle: "issued-discipline",
    title: "Zeilen",
    weight: 1,
  });
  await query.insert(s.course).values({
    id: ids.course,
    handle: "issued-course",
    title: "Kielboot",
    disciplineId: ids.discipline,
  });
  await query
    .insert(s.degree)
    .values({ id: ids.degree, handle: "issued-degree", rang: 99 });
  await query.insert(s.program).values({
    id: ids.program,
    handle: "issued-program",
    courseId: ids.course,
    degreeId: ids.degree,
  });
  await query.insert(s.curriculum).values({
    id: ids.curriculum,
    programId: ids.program,
    revision: "issued-revision",
  });
  await query
    .insert(s.gearType)
    .values({ id: ids.gearType, handle: "issued-gear-type", title: "Valk" });
  await query
    .insert(s.curriculumGearLink)
    .values({ curriculumId: ids.curriculum, gearTypeId: ids.gearType });
  await query.insert(s.studentCurriculum).values({
    id: ids.studentCurriculum,
    personId: ids.person,
    curriculumId: ids.curriculum,
    gearTypeId: ids.gearType,
  });

  let next = 0;
  const insertCertificates = async (
    certificates: {
      id?: string;
      locationId?: string;
      issuedAt: string | null;
      visibleFrom?: string | ReturnType<typeof sql> | null;
      deletedAt?: ReturnType<typeof sql>;
    }[],
  ) => {
    const values = certificates.map((certificate) => ({
      id: certificate.id ?? randomUUID(),
      locationId: certificate.locationId ?? ids.location,
      studentCurriculumId: ids.studentCurriculum,
      issuedAt: certificate.issuedAt,
      visibleFrom:
        certificate.visibleFrom === undefined
          ? sql`now()`
          : certificate.visibleFrom,
      deletedAt: certificate.deletedAt,
      handle: String(next++).padStart(10, "0"),
    }));
    await query.insert(s.certificate).values(values);
    return values.map(({ id }) => id);
  };

  return { ids, insertCertificates };
}

async function readAllPages(
  input: Omit<Parameters<typeof listIssued>[0], "after">,
) {
  const pages = [];
  let after: Parameters<typeof listIssued>[0]["after"];
  do {
    const page = await listIssued({ ...input, after });
    assert.ok(page.items.length <= input.limit);
    pages.push(page);
    after = page.nextAfter ?? undefined;
  } while (after);
  return pages;
}

const sortedIds = (ids: string[]) => [...ids].sort();

// ---------------------------------------------------------------------------
// Paging

test("pages return every certificate exactly once, across microsecond steps and ties", () =>
  withTestTransaction(async () => {
    const { ids, insertCertificates } = await createFixture();

    // Two timestamps one microsecond apart, around a millisecond boundary
    // that a Date would collapse, and three certificates sharing one.
    const base = "2026-05-01T09:30:00.123";
    const tied = sortedIds([randomUUID(), randomUUID(), randomUUID()]);
    const expected = [
      { issuedAt: "2026-05-01T09:29:59.999999Z", id: randomUUID() },
      { issuedAt: `${base}000Z`, id: randomUUID() },
      ...tied.map((id) => ({ issuedAt: `${base}455Z`, id })),
      { issuedAt: `${base}456Z`, id: randomUUID() },
      { issuedAt: `${base}457Z`, id: randomUUID() },
      { issuedAt: "2026-05-01T09:30:00.124000Z", id: randomUUID() },
    ];
    // Insert in reverse so insertion order cannot pass for sort order.
    await insertCertificates([...expected].reverse());

    const all = await listIssued({ locationIds: [ids.location], limit: 100 });
    assert.equal(all.nextAfter, null);
    assert.deepEqual(
      all.items.map(({ issuedAt, id }) => ({ issuedAt, id })),
      expected,
    );

    for (const limit of [1, 2, 3, expected.length - 1, expected.length]) {
      const pages = await readAllPages({ locationIds: [ids.location], limit });
      assert.deepEqual(
        pages.flatMap((page) =>
          page.items.map(({ issuedAt, id }) => ({ issuedAt, id })),
        ),
        expected,
        `limit ${limit}`,
      );
      assert.equal(pages.length, Math.ceil(expected.length / limit));
      // The key handed out is the last item of its page, unchanged.
      for (const page of pages.slice(0, -1)) {
        const last = page.items.at(-1);
        assert.ok(last);
        assert.deepEqual(page.nextAfter, {
          issuedAt: last.issuedAt,
          id: last.id,
        });
      }
    }

    // A key inside a tie continues with the next id of that tie.
    const [firstTied, secondTied, thirdTied] = tied;
    assert.ok(firstTied && secondTied && thirdTied);
    const afterTie = await listIssued({
      locationIds: [ids.location],
      after: { issuedAt: `${base}455Z`, id: firstTied },
      limit: 2,
    });
    assert.deepEqual(
      afterTie.items.map(({ id }) => id),
      [secondTied, thirdTied],
    );
    assert.deepEqual(afterTie.nextAfter, {
      issuedAt: `${base}455Z`,
      id: thirdTied,
    });

    // The key may be written with an offset: the same instant.
    const withOffset = await listIssued({
      locationIds: [ids.location],
      after: { issuedAt: "2026-05-01T11:30:00.123455+02:00", id: thirdTied },
      limit: 100,
    });
    assert.deepEqual(
      withOffset.items.map(({ issuedAt }) => issuedAt),
      [`${base}456Z`, `${base}457Z`, "2026-05-01T09:30:00.124000Z"],
    );
  }));

// ---------------------------------------------------------------------------
// Filters

test("only certificates of the given locations appear", () =>
  withTestTransaction(async () => {
    const { ids, insertCertificates } = await createFixture();
    const issuedAt = "2026-05-01T09:30:00.000000Z";
    const [own] = await insertCertificates([{ issuedAt }]);
    const [other] = await insertCertificates([
      { issuedAt, locationId: ids.otherLocation },
    ]);
    assert.ok(own && other);

    const ownPage = await listIssued({
      locationIds: [ids.location],
      limit: 10,
    });
    assert.deepEqual(
      ownPage.items.map(({ id }) => id),
      [own],
    );
    assert.equal(ownPage.items[0]?.location.id, ids.location);

    const otherPage = await listIssued({
      locationIds: [ids.otherLocation],
      limit: 10,
    });
    assert.deepEqual(
      otherPage.items.map(({ id }) => id),
      [other],
    );

    const unknown = await listIssued({
      locationIds: [randomUUID()],
      limit: 10,
    });
    assert.deepEqual(unknown, { items: [], nextAfter: null });

    const both = await listIssued({
      locationIds: [ids.location, ids.otherLocation],
      limit: 10,
    });
    assert.deepEqual(
      both.items.map(({ id }) => id),
      sortedIds([own, other]),
    );
  }));

test("issuedAfter is inclusive and issuedBefore exclusive, to the microsecond", () =>
  withTestTransaction(async () => {
    const { ids, insertCertificates } = await createFixture();
    const issuedAfter = "2026-04-01T00:00:00.000001Z";
    const issuedBefore = "2026-04-02T00:00:00.000001Z";
    const [beforeStart, atStart, lastInside, atEnd] = await insertCertificates([
      { issuedAt: "2026-04-01T00:00:00.000000Z" },
      { issuedAt: issuedAfter },
      { issuedAt: "2026-04-02T00:00:00.000000Z" },
      { issuedAt: issuedBefore },
    ]);
    assert.ok(beforeStart && atStart && lastInside && atEnd);

    const window = await listIssued({
      locationIds: [ids.location],
      issuedAfter,
      issuedBefore,
      limit: 10,
    });
    assert.deepEqual(
      window.items.map(({ id }) => id),
      [atStart, lastInside],
    );

    const onlyAfter = await listIssued({
      locationIds: [ids.location],
      issuedAfter,
      limit: 10,
    });
    assert.deepEqual(
      onlyAfter.items.map(({ id }) => id),
      [atStart, lastInside, atEnd],
    );

    const onlyBefore = await listIssued({
      locationIds: [ids.location],
      issuedBefore,
      limit: 10,
    });
    assert.deepEqual(
      onlyBefore.items.map(({ id }) => id),
      [beforeStart, atStart, lastInside],
    );

    // Bounds with an offset mean the same instant.
    const withOffset = await listIssued({
      locationIds: [ids.location],
      issuedAfter: "2026-04-01T02:00:00.000001+02:00",
      issuedBefore: "2026-04-02T02:00:00.000001+02:00",
      limit: 10,
    });
    assert.deepEqual(
      withOffset.items.map(({ id }) => id),
      [atStart, lastInside],
    );
  }));

test("leaves out certificates that are not issued, withdrawn, or not yet visible", () =>
  withTestTransaction(async () => {
    const { ids, insertCertificates } = await createFixture();
    const issuedAt = "2026-05-01T09:30:00.000000Z";
    const [visible] = await insertCertificates([
      { issuedAt },
      { issuedAt: null, visibleFrom: null },
      { issuedAt: null },
      { issuedAt, deletedAt: sql`now()` },
      { issuedAt, visibleFrom: null },
      { issuedAt, visibleFrom: sql`now() + interval '1 microsecond'` },
      { issuedAt, visibleFrom: sql`now() + interval '1 day'` },
    ]);
    const [visibleSinceLastYear] = await insertCertificates([
      { issuedAt, visibleFrom: sql`now() - interval '1 year'` },
    ]);
    assert.ok(visible && visibleSinceLastYear);

    const page = await listIssued({ locationIds: [ids.location], limit: 10 });
    assert.deepEqual(
      page.items.map(({ id }) => id),
      sortedIds([visible, visibleSinceLastYear]),
    );
  }));

// ---------------------------------------------------------------------------
// The resource

test("returns the full resource with trimmed values and handle fallbacks", () =>
  withTestTransaction(async () => {
    const { ids, insertCertificates } = await createFixture();
    const [id] = await insertCertificates([
      { issuedAt: "2026-04-04T15:10:27.453286+02:00" },
    ]);

    const { items } = await listIssued({
      locationIds: [ids.location],
      limit: 1,
    });
    assert.equal(
      JSON.stringify(items),
      JSON.stringify([
        {
          id,
          issuedAt: "2026-04-04T13:10:27.453286Z",
          title: "Kielboot issued-degree",
          location: {
            id: ids.location,
            handle: "issued-school",
            name: "Issued School",
          },
          course: { handle: "issued-course", title: "Kielboot" },
          discipline: { handle: "issued-discipline", title: "Zeilen" },
          gearType: { handle: "issued-gear-type", title: "Valk" },
          degree: { handle: "issued-degree", title: "issued-degree", rank: 99 },
          categories: [],
          holder: {
            id: ids.person,
            firstName: "Fixture",
            lastNamePrefix: null,
            lastName: "Holder",
            dateOfBirth: "2015-04-03",
          },
          number: "0000000000",
        },
      ]),
    );
  }));

/**
 * Inserts the categories and links each one without `link: false` to the
 * fixture's course, then reads the one certificate's categories.
 */
async function categoriesOf(
  categories: {
    id: string;
    handle: string;
    title?: string;
    weight: number;
    parentCategoryId?: string;
    link?: false;
  }[],
) {
  const query = useQuery();
  const { ids, insertCertificates } = await createFixture();
  await insertCertificates([{ issuedAt: "2026-05-01T09:30:00.000000Z" }]);
  await query
    .insert(s.category)
    .values(categories.map(({ link: _, ...category }) => category));
  const linked = categories.filter(({ link }) => link !== false);
  if (linked.length > 0)
    await query
      .insert(s.courseCategory)
      .values(
        linked.map(({ id }) => ({ courseId: ids.course, categoryId: id })),
      );

  const { items } = await listIssued({
    locationIds: [ids.location],
    limit: 10,
  });
  assert.equal(items.length, 1);
  return items[0]?.categories;
}

test("returns every category of the course, ordered by type weight, then type handle", () =>
  withTestTransaction(async () => {
    const ageCategory = randomUUID();
    const water = randomUUID();
    const otherType = randomUUID();
    const categories = await categoriesOf([
      { id: ageCategory, handle: "leeftijdscategorie", weight: 2, link: false },
      {
        id: water,
        handle: "vaarwater",
        title: "Vaarwater",
        weight: 1,
        link: false,
      },
      { id: otherType, handle: "issued-type", weight: 2, link: false },
      {
        id: randomUUID(),
        handle: "volwassenen",
        title: "Volwassenen",
        weight: 0,
        parentCategoryId: ageCategory,
      },
      {
        id: randomUUID(),
        handle: "zee",
        title: "Zee",
        weight: 5,
        parentCategoryId: water,
      },
      {
        id: randomUUID(),
        handle: "issued-type-child",
        weight: 9,
        parentCategoryId: otherType,
      },
    ]);
    assert.deepEqual(categories, [
      {
        type: { handle: "vaarwater", title: "Vaarwater" },
        handle: "zee",
        title: "Zee",
      },
      {
        type: { handle: "issued-type", title: "issued-type" },
        handle: "issued-type-child",
        title: "issued-type-child",
      },
      {
        type: { handle: "leeftijdscategorie", title: "leeftijdscategorie" },
        handle: "volwassenen",
        title: "Volwassenen",
      },
    ]);
  }));

test("returns every category of one type, ordered by weight, then handle", () =>
  withTestTransaction(async () => {
    const ageCategory = randomUUID();
    const categories = await categoriesOf([
      { id: ageCategory, handle: "leeftijdscategorie", weight: 1, link: false },
      {
        id: randomUUID(),
        handle: "issued-a-heavy",
        weight: 2,
        parentCategoryId: ageCategory,
      },
      {
        id: randomUUID(),
        handle: "issued-c-light",
        weight: 1,
        parentCategoryId: ageCategory,
      },
      {
        id: randomUUID(),
        handle: "issued-b-light",
        title: " Jeugd ",
        weight: 1,
        parentCategoryId: ageCategory,
      },
    ]);
    assert.deepEqual(
      categories?.map(({ handle, title }) => ({ handle, title })),
      [
        { handle: "issued-b-light", title: "Jeugd" },
        { handle: "issued-c-light", title: "issued-c-light" },
        { handle: "issued-a-heavy", title: "issued-a-heavy" },
      ],
    );
  }));

test("puts a category without a type last, with type null", () =>
  withTestTransaction(async () => {
    const water = randomUUID();
    const categories = await categoriesOf([
      { id: water, handle: "vaarwater", weight: 9, link: false },
      { id: randomUUID(), handle: "issued-a-loose", weight: 0 },
      { id: randomUUID(), handle: "zee", weight: 9, parentCategoryId: water },
    ]);
    assert.deepEqual(categories, [
      {
        type: { handle: "vaarwater", title: "vaarwater" },
        handle: "zee",
        title: "zee",
      },
      { type: null, handle: "issued-a-loose", title: "issued-a-loose" },
    ]);
  }));

test("falls back to the handle for a stored empty title of a category and its type", () =>
  withTestTransaction(async () => {
    const water = randomUUID();
    const categories = await categoriesOf([
      { id: water, handle: "vaarwater", title: "", weight: 1, link: false },
      {
        id: randomUUID(),
        handle: "zee",
        title: " ",
        weight: 1,
        parentCategoryId: water,
      },
    ]);
    assert.deepEqual(categories, [
      {
        type: { handle: "vaarwater", title: "vaarwater" },
        handle: "zee",
        title: "zee",
      },
    ]);
  }));

test("refuses bounds finer than microseconds and out-of-range limits", () =>
  withTestTransaction(async () => {
    const locationIds: [string] = [randomUUID()];
    await assert.rejects(
      listIssued({
        locationIds,
        issuedAfter: "2026-04-01T00:00:00.0000001Z",
        limit: 10,
      }),
    );
    await assert.rejects(
      listIssued({
        locationIds,
        after: { issuedAt: "2026-04-01T00:00:00.1234567Z", id: randomUUID() },
        limit: 10,
      }),
    );
    await assert.rejects(listIssued({ locationIds, limit: 0 }));
    await assert.rejects(listIssued({ locationIds, limit: 1001 }));
    await assert.rejects(
      listIssued({ locationIds: [] as unknown as [string], limit: 10 }),
    );
  }));

test("refuses an offset PostgreSQL would refuse, and accepts the largest it takes", () =>
  withTestTransaction(async () => {
    const locationIds: [string] = [randomUUID()];
    for (const issuedAfter of [
      "2026-04-01T00:00:00+02:99",
      "2026-04-01T00:00:00+02:60",
      "2026-04-01T00:00:00+16:00",
    ])
      await assert.rejects(
        listIssued({ locationIds, issuedAfter, limit: 10 }),
        // The validator's refusal, not the database's.
        (error: unknown) =>
          error instanceof Error && error.cause instanceof ZodError,
        issuedAfter,
      );
    for (const issuedAfter of [
      "2026-04-01T00:00:00+15:59",
      "2026-04-01T00:00:00-15:59",
    ])
      assert.deepEqual(
        (await listIssued({ locationIds, issuedAfter, limit: 10 })).items,
        [],
      );
  }));

// ---------------------------------------------------------------------------
// The mapping rules, without a database

const row: IssuedCertificateRow = {
  id: "00000000-0000-4000-8000-000000000001",
  issuedAt: "2026-04-04T13:10:27.453286Z",
  location: {
    id: "00000000-0000-4000-8000-000000000002",
    handle: "zeilschool-x",
    name: " Zeilschool X ",
  },
  course: { handle: "kielboot", title: " Kielboot " },
  discipline: { handle: "zeilen", title: "Zeilen" },
  gearType: { handle: "valk", title: "Valk" },
  degree: { handle: "niveau-1", title: " Niveau 1 ", rank: 1 },
  categories: [
    {
      type: { handle: "leeftijdscategorie", title: " Leeftijdscategorie " },
      handle: "jeugd",
      title: " Jeugd ",
    },
    { type: null, handle: "zee", title: "Zee" },
  ],
  holder: {
    id: "00000000-0000-4000-8000-000000000003",
    firstName: " Voornaam ",
    lastNamePrefix: " van ",
    lastName: " Achternaam ",
    dateOfBirth: "2015-04-03",
  },
  number: "ABC1234567",
};

test("maps a row in the contract's field order", () => {
  assert.equal(
    JSON.stringify(toIssuedCertificate(row)),
    JSON.stringify({
      id: row.id,
      issuedAt: "2026-04-04T13:10:27.453286Z",
      title: "Kielboot Niveau 1",
      location: {
        id: row.location.id,
        handle: "zeilschool-x",
        name: "Zeilschool X",
      },
      course: { handle: "kielboot", title: "Kielboot" },
      discipline: { handle: "zeilen", title: "Zeilen" },
      gearType: { handle: "valk", title: "Valk" },
      degree: { handle: "niveau-1", title: "Niveau 1", rank: 1 },
      categories: [
        {
          type: { handle: "leeftijdscategorie", title: "Leeftijdscategorie" },
          handle: "jeugd",
          title: "Jeugd",
        },
        { type: null, handle: "zee", title: "Zee" },
      ],
      holder: {
        id: row.holder.id,
        firstName: "Voornaam",
        lastNamePrefix: "van",
        lastName: "Achternaam",
        dateOfBirth: "2015-04-03",
      },
      number: "ABC1234567",
    }),
  );
});

test("falls back to handles for null and blank names and titles", () => {
  for (const empty of [null, "", " \t "]) {
    const item = toIssuedCertificate({
      ...row,
      location: { ...row.location, name: empty },
      course: { ...row.course, title: empty },
      degree: { ...row.degree, title: empty },
      discipline: { ...row.discipline, title: empty },
      gearType: { ...row.gearType, title: empty },
      categories: [
        {
          type: { handle: "leeftijdscategorie", title: empty },
          handle: "jeugd",
          title: empty,
        },
      ],
      holder: {
        ...row.holder,
        lastNamePrefix: empty,
        lastName: empty,
        dateOfBirth: empty,
      },
    });
    assert.equal(item.title, "kielboot niveau-1");
    assert.equal(item.location.name, item.location.handle);
    for (const entry of [
      item.course,
      item.degree,
      item.discipline,
      item.gearType,
      item.categories[0],
      item.categories[0]?.type,
    ]) {
      assert.ok(entry);
      assert.equal(entry.title, entry.handle);
    }
    assert.equal(item.holder.lastNamePrefix, null);
    assert.equal(item.holder.lastName, null);
    assert.equal(item.holder.dateOfBirth, null);
  }
  assert.deepEqual(
    toIssuedCertificate({ ...row, categories: [] }).categories,
    [],
  );
});
