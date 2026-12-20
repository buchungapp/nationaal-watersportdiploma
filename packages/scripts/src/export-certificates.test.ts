import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs, {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test from "node:test";
import { type Certificate, withDatabase, withTransaction } from "@nawadi/core";
import { createDatabase, migrateDatabase, schema as s } from "@nawadi/db";
import { sql } from "drizzle-orm";
import {
  defaultExportPath,
  EXPORT_PAGE_SIZE,
  guardOutputPath,
  parseExportOptions,
  queryCertificateExport,
  validateCertificate,
  writeExportFile,
} from "./utils/certificate-export.ts";

// The trimming and fallback rules live in core (Certificate.listIssued) and
// are tested there. The export validates what core returns.
const item: Certificate.IssuedCertificate = {
  id: "00000000-0000-4000-8000-000000000001",
  issuedAt: "2026-04-04T13:10:27.453286Z",
  title: "Kielboot Niveau 1",
  location: {
    id: "00000000-0000-4000-8000-000000000002",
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
    id: "00000000-0000-4000-8000-000000000003",
    firstName: "Voornaam",
    lastNamePrefix: "van",
    lastName: "Achternaam",
    dateOfBirth: "2015-04-03",
  },
  number: "ABC1234567",
};

test("validates the exact certificate resource in the contract's field order", () => {
  // Keys in a different order come out in the contract's order.
  const { degree, ...rest } = item;
  assert.equal(
    JSON.stringify(validateCertificate({ degree, ...rest })),
    JSON.stringify(item),
  );
  assert.deepEqual(
    validateCertificate({ ...item, categories: [] }).categories,
    [],
  );
});

test("validation reports the certificate id and field path only", () => {
  const invalid = (
    change: Partial<Record<keyof Certificate.IssuedCertificate, unknown>>,
  ) => ({ ...item, ...change }) as Certificate.IssuedCertificate;
  assert.throws(
    () =>
      validateCertificate(
        invalid({
          holder: { ...item.holder, dateOfBirth: "invalid private value" },
        }),
      ),
    {
      message: `Certificate ${item.id} failed validation at holder.dateOfBirth.`,
    },
  );
  assert.throws(() => validateCertificate(invalid({ issuedAt: "infinity" })), {
    message: `Certificate ${item.id} failed validation at issuedAt.`,
  });
  // The contract keeps six fractional digits.
  assert.throws(
    () =>
      validateCertificate(invalid({ issuedAt: "2026-04-04T13:10:27.453Z" })),
    { message: `Certificate ${item.id} failed validation at issuedAt.` },
  );
  assert.throws(() => validateCertificate(invalid({ title: "" })), {
    message: `Certificate ${item.id} failed validation at title.`,
  });
  assert.throws(
    () => validateCertificate(invalid({ id: "not-a-uuid", number: "short" })),
    { message: "Certificate (invalid UUID) failed validation at id." },
  );
  // Reject each API-only field independently, including an empty award list.
  for (const [key, value] of Object.entries({
    curriculumId: item.id,
    moduleIds: [],
    extra: "private value",
  })) {
    assert.throws(() => validateCertificate({ ...item, [key]: value }), {
      message: `Certificate ${item.id} failed validation at ${key}.`,
    });
  }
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

test("a temporary file that cannot be removed still leaves a checked export, and says so", async (t) => {
  const fixture = await mkdtemp(
    path.join(process.cwd(), ".certificate-export-test-"),
  );
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const root = path.join(fixture, "repo");
  await mkdir(root);
  const output = path.join(fixture, "exports", "export.json");

  // Removing the temporary file fails; every other unlink works.
  const original = fs.unlink;
  t.mock.method(fs, "unlink", async (file: string) => {
    if (file.endsWith(".tmp"))
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    return original(file);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  await assert.rejects(
    writeExportFile(output, "{}\n", { createDirectory: true, root }),
    (error: unknown) =>
      error instanceof Error &&
      error.message.startsWith("The export was written to ") &&
      error.message.includes(".tmp") &&
      error.message.endsWith("delete it."),
  );
  assert.equal(await readFile(output, "utf8"), "{}\n");
});

// Use a disposable test database explicitly selected for this test.
const testPgUri = process.env.CERTIFICATE_EXPORT_TEST_PGURI;

test(
  "queries visible certificates, counts exclusions, and returns every category",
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
    } finally {
      await database.$client.end();
    }
    const rollback = Symbol();
    await withDatabase({ connectionString: testPgUri, max: 1 }, () =>
      assert.rejects(
        withTransaction(async (tx) => {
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

          // A transaction other than core's current one would make
          // listIssued read another snapshot: the export refuses.
          await assert.rejects(
            queryCertificateExport({} as typeof tx, options),
            /core's transaction context/,
          );

          const withoutCategories = await queryCertificateExport(tx, options);
          assert.deepEqual(
            withoutCategories.items.map(({ id }) => id),
            [lowerBoundId, earlierId, laterId],
          );
          assert.deepEqual(withoutCategories.exclusions, [
            { locationId, count: 2 },
          ]);
          assert.deepEqual(
            withoutCategories.coursesWithMultipleAgeCategories,
            [],
          );
          for (const resource of withoutCategories.items) {
            assert.deepEqual(resource.categories, []);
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
          const withCategories = await queryCertificateExport(tx, options);
          assert.equal(withCategories.items.length, 3);
          const ageCategory = {
            handle: "leeftijdscategorie",
            title: "leeftijdscategorie",
          };
          for (const resource of withCategories.items) {
            assert.deepEqual(resource.categories, [
              {
                type: ageCategory,
                handle: "export-b-light",
                title: "export-b-light",
              },
              {
                type: ageCategory,
                handle: "export-c-light",
                title: "export-c-light",
              },
              {
                type: ageCategory,
                handle: "export-a-heavy",
                title: "export-a-heavy",
              },
              {
                type: null,
                handle: "export-unrelated",
                title: "export-unrelated",
              },
            ]);
          }
          assert.deepEqual(withCategories.coursesWithMultipleAgeCategories, [
            "export-course",
          ]);

          await assert.rejects(
            queryCertificateExport(tx, {
              ...options,
              locations: ["missing", "deleted-school"],
            }),
            {
              message: 'Unknown location handles: "missing", "deleted-school".',
            },
          );
          // More than one page of Certificate.listIssued, read in a loop.
          await tx.insert(s.certificate).values(
            Array.from({ length: EXPORT_PAGE_SIZE }, (_, i) => ({
              ...visible,
              id: randomUUID(),
              issuedAt: `2026-04-01T16:00:00.${String(i % 7).padStart(6, "0")}Z`,
              handle: `P${String(i).padStart(9, "0")}`,
            })),
          );
          const paged = await queryCertificateExport(tx, options);
          assert.equal(paged.items.length, EXPORT_PAGE_SIZE + 3);
          assert.equal(
            new Set(paged.items.map(({ id }) => id)).size,
            EXPORT_PAGE_SIZE + 3,
          );
          const keys = paged.items.map(
            ({ issuedAt, id }) => `${issuedAt} ${id}`,
          );
          assert.deepEqual(keys, [...keys].sort());

          throw rollback;
        }),
        (error) => error === rollback,
      ),
    );
  },
);
