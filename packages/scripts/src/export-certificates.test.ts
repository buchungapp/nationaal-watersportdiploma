import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createDatabase, migrateDatabase, schema as s } from "@nawadi/db";
import { sql } from "drizzle-orm";
import {
  type CertificateExportRow,
  defaultExportPath,
  getCoursesWithMultipleAgeGroups,
  guardOutputPath,
  mapCertificate,
  parseExportOptions,
  queryCertificateExport,
} from "./utils/certificate-export.ts";

const row: CertificateExportRow = {
  id: "00000000-0000-4000-8000-000000000001",
  issuedAt: "2026-04-04 15:10:27.453286+02",
  location: {
    id: "00000000-0000-4000-8000-000000000002",
    handle: "zeilschool-x",
    name: " Zeilschool X ",
  },
  course: { handle: "kielboot", title: " Kielboot " },
  degree: { handle: "niveau-1", title: " Niveau 1 ", rank: 1 },
  discipline: { handle: "zeilen", title: "Zeilen" },
  gearType: { handle: "valk", title: "Valk" },
  ageGroup: { handle: "jeugd", title: "Jeugd", count: 1 },
  holder: {
    id: "00000000-0000-4000-8000-000000000003",
    firstName: " Voornaam ",
    lastNamePrefix: " van ",
    lastName: " Achternaam ",
    dateOfBirth: " 2015-04-03 ",
  },
  number: "ABC1234567",
};

test("maps the exact certificate resource in field order", () => {
  const expected = {
    id: row.id,
    issuedAt: "2026-04-04T13:10:27.453286Z",
    title: "Kielboot Niveau 1",
    location: {
      id: row.location.id,
      handle: "zeilschool-x",
      name: "Zeilschool X",
    },
    course: { handle: "kielboot", title: "Kielboot" },
    degree: { handle: "niveau-1", title: "Niveau 1", rank: 1 },
    discipline: { handle: "zeilen", title: "Zeilen" },
    gearType: { handle: "valk", title: "Valk" },
    ageGroup: { handle: "jeugd", title: "Jeugd" },
    holder: {
      id: row.holder.id,
      firstName: "Voornaam",
      lastNamePrefix: "van",
      lastName: "Achternaam",
      dateOfBirth: "2015-04-03",
    },
    number: "ABC1234567",
  };
  assert.equal(JSON.stringify(mapCertificate(row)), JSON.stringify(expected));
});

test("uses handles as fallbacks for null and blank names and titles", () => {
  for (const empty of [null, "", " \t "]) {
    const item = mapCertificate({
      ...row,
      location: { ...row.location, name: empty },
      course: { ...row.course, title: empty },
      degree: { ...row.degree, title: empty },
      discipline: { ...row.discipline, title: empty },
      gearType: { ...row.gearType, title: empty },
      ageGroup: { handle: "jeugd", title: empty, count: 1 },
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
      item.ageGroup,
    ]) {
      assert.ok(entry);
      assert.equal(entry.title, entry.handle);
    }
    assert.equal(item.holder.lastNamePrefix, null);
    assert.equal(item.holder.lastName, null);
    assert.equal(item.holder.dateOfBirth, null);
  }
});

test("maps missing age groups and reports each course with several age groups once", () => {
  const missing = { ...row, ageGroup: null };
  const multiple = {
    ...row,
    ageGroup: { handle: "jeugd", title: "Jeugd", count: 3 },
  };
  assert.equal(mapCertificate(missing).ageGroup, null);
  assert.deepEqual(mapCertificate(multiple).ageGroup, {
    handle: "jeugd",
    title: "Jeugd",
  });
  assert.deepEqual(
    getCoursesWithMultipleAgeGroups([missing, row, multiple, multiple]),
    ["kielboot"],
  );
});

test("validation reports the certificate id and field path only", () => {
  assert.throws(
    () =>
      mapCertificate({
        ...row,
        holder: { ...row.holder, dateOfBirth: "invalid private value" },
      }),
    {
      message: `Certificate ${row.id} failed validation at holder.dateOfBirth.`,
    },
  );
  assert.throws(() => mapCertificate({ ...row, issuedAt: "infinity" }), {
    message: `Certificate ${row.id} failed validation at issuedAt.`,
  });
});

const now = new Date("2026-12-18T15:30:00.991Z");
const requiredOptions = ["--location", "one", "--issued-after", "2026-12-17"];

test("parses repeated and comma-separated locations and normalizes ISO bounds", () => {
  const options = parseExportOptions(
    [
      "--",
      "--location",
      "one, two",
      "--location=three,one",
      "--issued-after",
      "2026-12-17",
      "--issued-before",
      "2026-12-18T10:00:00.123400+02:00",
      "--out",
      "my-export.json",
    ],
    now,
  );
  assert.deepEqual(options, {
    help: false,
    locations: ["one", "two", "three"],
    issuedAfter: "2026-12-17T00:00:00.000Z",
    issuedBefore: "2026-12-18T08:00:00.1234Z",
    out: "my-export.json",
    now,
  });
  assert.deepEqual(parseExportOptions(requiredOptions, now), {
    help: false,
    locations: ["one"],
    issuedAfter: "2026-12-17T00:00:00.000Z",
    issuedBefore: now.toISOString(),
    out: undefined,
    now,
  });
  assert.equal(
    defaultExportPath(now, "/home/owner"),
    "/home/owner/nwd-exports/certificates-20261218T153000Z.json",
  );
});

test("rejects missing and malformed options and accepts help", () => {
  assert.deepEqual(parseExportOptions(["--help"]), { help: true });
  assert.throws(
    () => parseExportOptions(["--issued-after", "2026-12-17"]),
    /--location/,
  );
  assert.throws(
    () => parseExportOptions(["--location", "one"]),
    /--issued-after is required/,
  );
  assert.throws(
    () => parseExportOptions([...requiredOptions, "--unknown"]),
    /Unknown argument/,
  );
  assert.throws(
    () => parseExportOptions([...requiredOptions, "--out"]),
    /missing option value/,
  );
  assert.throws(
    () =>
      parseExportOptions([...requiredOptions, "--issued-before", "2026-02-30"]),
    /ISO date/,
  );
  assert.throws(
    () =>
      parseExportOptions([...requiredOptions, "--issued-before", "2026-12-16"]),
    /must be earlier/,
  );
  // PostgreSQL would round a bound finer than microseconds.
  assert.throws(
    () =>
      parseExportOptions([
        ...requiredOptions,
        "--issued-before",
        "2026-12-18T10:00:00.1234564Z",
      ]),
    /microseconds/,
  );
  assert.equal(
    parseExportOptions([
      ...requiredOptions,
      "--issued-before",
      "2026-12-18T10:00:00.1230000Z",
    ]).issuedBefore,
    "2026-12-18T10:00:00.123Z",
  );
});

test("keeps six fractional digits in issuedAt", () => {
  assert.equal(
    mapCertificate({ ...row, issuedAt: "2026-04-04 15:10:27+02" }).issuedAt,
    "2026-04-04T13:10:27.000000Z",
  );
  assert.equal(
    mapCertificate({ ...row, issuedAt: "2026-04-04 15:10:27.45+02" }).issuedAt,
    "2026-04-04T13:10:27.450000Z",
  );
});

test("guards output paths inside the repository, through symlinks, and at existing files", async (t) => {
  const fixture = await mkdtemp(
    path.join(process.cwd(), ".certificate-export-test-"),
  );
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const root = path.join(fixture, "repo");
  const outside = path.join(fixture, "repo-exports");
  await mkdir(root);
  await mkdir(outside);
  const valid = path.join(outside, "new", "export.json");
  assert.equal(await guardOutputPath(valid, root), valid);
  await assert.rejects(
    guardOutputPath(path.join(root, "new", "export.json"), root),
    /inside the git working tree/,
  );
  await assert.rejects(
    guardOutputPath(path.join(fixture, "export.json")),
    /inside the git working tree/,
  );
  const link = path.join(outside, "repo-link");
  await symlink(root, link);
  await assert.rejects(
    guardOutputPath(path.join(link, "new", "export.json"), root),
    /inside the git working tree/,
  );
  const existing = path.join(outside, "existing.json");
  await writeFile(existing, "");
  await assert.rejects(guardOutputPath(existing, root), /overwrite/);
  const dangling = path.join(outside, "dangling.json");
  await symlink(path.join(outside, "missing"), dangling);
  await assert.rejects(guardOutputPath(dangling, root), /overwrite/);
});

// Use a disposable test database explicitly selected for this test.
const testPgUri = process.env.CERTIFICATE_EXPORT_TEST_PGURI;

test(
  "queries visible certificates, counts exclusions, and selects one age group",
  {
    skip: testPgUri
      ? false
      : "Set CERTIFICATE_EXPORT_TEST_PGURI to a disposable database.",
  },
  async () => {
    assert.ok(testPgUri);
    const database = createDatabase({ connectionString: testPgUri, max: 1 });
    try {
      await migrateDatabase(database);
      const rollback = Symbol();
      await assert.rejects(
        database.transaction(async (tx) => {
          const locationId = randomUUID();
          const otherLocationId = randomUUID();
          const deletedLocationId = randomUUID();
          const personId = randomUUID();
          const disciplineId = randomUUID();
          const courseId = randomUUID();
          const degreeId = randomUUID();
          const programId = randomUUID();
          const curriculumId = randomUUID();
          const gearTypeId = randomUUID();
          const studentCurriculumId = randomUUID();

          await tx.insert(s.location).values([
            { id: locationId, handle: "export-school" },
            { id: otherLocationId, handle: "other-school" },
            {
              id: deletedLocationId,
              handle: "deleted-school",
              deletedAt: sql`now()`,
            },
          ]);
          await tx.insert(s.person).values({
            id: personId,
            firstName: "Fixture",
            dateOfBirth: "2015-04-03",
          });
          await tx.insert(s.discipline).values({
            id: disciplineId,
            handle: "export-discipline",
            weight: 1,
          });
          await tx
            .insert(s.course)
            .values({ id: courseId, handle: "export-course", disciplineId });
          await tx
            .insert(s.degree)
            .values({ id: degreeId, handle: "export-degree", rang: 99 });
          await tx.insert(s.program).values({
            id: programId,
            handle: "export-program",
            courseId,
            degreeId,
          });
          await tx.insert(s.curriculum).values({
            id: curriculumId,
            programId,
            revision: "export-revision",
          });
          await tx
            .insert(s.gearType)
            .values({ id: gearTypeId, handle: "export-gear-type" });
          await tx
            .insert(s.curriculumGearLink)
            .values({ curriculumId, gearTypeId });
          await tx.insert(s.studentCurriculum).values({
            id: studentCurriculumId,
            personId,
            curriculumId,
            gearTypeId,
          });

          const options = {
            locations: ["export-school"],
            issuedAfter: "2026-04-01T00:00:00.000Z",
            issuedBefore: "2026-04-02T00:00:00.000Z",
          };
          const during = "2026-04-01T15:00:00.000Z";
          const visible = {
            locationId,
            studentCurriculumId,
            issuedAt: during,
            visibleFrom: sql`now()`,
          };
          const [earlierId, laterId] = [randomUUID(), randomUUID()].sort();
          const lowerBoundId = randomUUID();
          const certificates = [
            { ...visible, id: laterId },
            { ...visible, id: earlierId },
            { ...visible, id: lowerBoundId, issuedAt: options.issuedAfter },
            { ...visible, deletedAt: sql`now()`, visibleFrom: null },
            { ...visible, issuedAt: null, visibleFrom: null },
            { ...visible, visibleFrom: null },
            { ...visible, visibleFrom: sql`now() + interval '1 day'` },
            { ...visible, locationId: otherLocationId, visibleFrom: null },
            {
              ...visible,
              issuedAt: "2026-03-31T23:59:59.999Z",
              visibleFrom: null,
            },
            { ...visible, issuedAt: options.issuedBefore, visibleFrom: null },
          ];
          await tx.insert(s.certificate).values(
            certificates.map((certificate, i) => ({
              ...certificate,
              handle: String(i).padStart(10, "0"),
            })),
          );

          const withoutAgeGroups = await queryCertificateExport(tx, options);
          assert.deepEqual(
            withoutAgeGroups.rows.map(({ id }) => id),
            [lowerBoundId, earlierId, laterId],
          );
          assert.deepEqual(withoutAgeGroups.exclusions, [
            { locationId, count: 2 },
          ]);
          for (const row of withoutAgeGroups.rows) {
            const resource = mapCertificate(row);
            assert.equal(resource.ageGroup, null);
            assert.equal(resource.holder.id, personId);
            assert.equal(resource.holder.dateOfBirth, "2015-04-03");
          }

          const parentCategoryId = randomUUID();
          await tx.insert(s.category).values({
            id: parentCategoryId,
            handle: "leeftijdscategorie",
            weight: 1,
          });
          const categories = [
            {
              id: randomUUID(),
              handle: "export-a-heavy",
              weight: 2,
              parentCategoryId,
            },
            {
              id: randomUUID(),
              handle: "export-c-light",
              weight: 1,
              parentCategoryId,
            },
            {
              id: randomUUID(),
              handle: "export-b-light",
              weight: 1,
              parentCategoryId,
            },
            { id: randomUUID(), handle: "export-unrelated", weight: 0 },
          ];
          await tx.insert(s.category).values(categories);
          await tx
            .insert(s.courseCategory)
            .values(categories.map(({ id }) => ({ courseId, categoryId: id })));
          const withAgeGroups = await queryCertificateExport(tx, options);
          assert.equal(withAgeGroups.rows.length, 3);
          for (const row of withAgeGroups.rows) {
            assert.deepEqual(mapCertificate(row).ageGroup, {
              handle: "export-b-light",
              title: "export-b-light",
            });
          }
          assert.deepEqual(
            getCoursesWithMultipleAgeGroups(withAgeGroups.rows),
            ["export-course"],
          );

          await assert.rejects(
            queryCertificateExport(tx, {
              ...options,
              locations: ["missing", "deleted-school"],
            }),
            {
              message: 'Unknown location handles: "missing", "deleted-school".',
            },
          );
          throw rollback;
        }),
        (error) => error === rollback,
      );
    } finally {
      await database.$client.end();
    }
  },
);
