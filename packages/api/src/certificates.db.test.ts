// Runs the transport against the database (PGURI), with the real core
// bridge and fakes only for the token and connection ports.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import {
  CertificatePage,
  CertificateWithHolder,
  Curriculum,
  CurriculumBatch,
  filterHash,
  ProgramPage,
} from "@nawadi/api-contract";
import {
  Certificate,
  useDatabase,
  useQuery,
  withDatabase,
  withTestTransaction,
} from "@nawadi/core";
import { schema as s } from "@nawadi/db";
import { eq, isNotNull, TransactionRollbackError } from "drizzle-orm";
import { Schema } from "effect";

import { coreBridgeLayer } from "./core-bridge.ts";
import type { ResolvedConnection } from "./ports.ts";
import {
  seedCertificates as seed,
  seedDegree,
  testDatabaseUri,
} from "./test-database.ts";
import {
  BOTH_SCOPES,
  createHarness,
  disposeHarnesses,
  ids,
} from "./test-harness.ts";

after(disposeHarnesses);

function connection(
  connectionId: string,
  location: { id: string; handle: string },
): ResolvedConnection {
  return {
    connectionId,
    appId: "7c8d9e0f-1a2b-4c3d-8e5f-60718293a4b5",
    location: { ...location, name: null },
    scopes: BOTH_SCOPES,
    appScopes: BOTH_SCOPES,
    connectedAt: "2026-04-01T08:00:00.000000Z",
  };
}

// Do not use withTestTransaction here. Its outer serializable transaction
// would mask the isolation level used by a real request.
test("a certificate page opens one read-only repeatable-read snapshot", async (t) => {
  await withDatabase(await testDatabaseUri(), async () => {
    const transaction = t.mock.method(useDatabase(), "transaction");
    const harness = await createHarness({ core: coreBridgeLayer });
    const response = await harness.request("/v1/certificates");
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(transaction.mock.callCount(), 1);
    assert.deepEqual(transaction.mock.calls[0]?.arguments[1], {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
  });
});

test("only the request transaction can see the page and its award references", async (t) => {
  await withDatabase(await testDatabaseUri(), async () => {
    const db = useDatabase();
    // A raw transaction keeps the fixtures invisible to other connections
    // without setting core's ambient transaction. Only the request's first
    // transaction gets a savepoint on the seeded connection.
    await assert.rejects(
      db.transaction(async (tx) => {
        const { locationA, curriculum } = await seed(tx);
        t.mock.method(db, "transaction", tx.transaction.bind(tx), { times: 1 });
        const harness = await createHarness({
          core: coreBridgeLayer,
          ports: {
            resolveConnection: async ({ connectionId }) => ({
              status: "active",
              connection: connection(connectionId, {
                id: locationA,
                handle: "api-school-a",
              }),
            }),
          },
        });
        const response = await harness.request("/v1/certificates?limit=1");
        assert.equal(response.status, 200, await response.clone().text());
        const page = Schema.decodeUnknownSync(CertificatePage)(
          await response.json(),
        );
        assert.equal(page.items[0]?.curriculumId, curriculum);
        tx.rollback();
      }),
      TransactionRollbackError,
    );
  });
});

test("a location never sees another location's certificates, page after page", () =>
  withTestTransaction(async () => {
    const { locationA, locationB, certificates } = await seed();
    const connectionA = randomUUID();
    const connectionB = randomUUID();
    const records = new Map<string, ResolvedConnection>([
      [
        connectionA,
        connection(connectionA, { id: locationA, handle: "api-school-a" }),
      ],
      [
        connectionB,
        connection(connectionB, { id: locationB, handle: "api-school-b" }),
      ],
    ]);
    const harness = await createHarness({
      core: coreBridgeLayer,
      ports: {
        resolveConnection: async ({ connectionId }) => {
          const record = records.get(connectionId);
          return record
            ? { status: "active", connection: record }
            : { status: "connection_inactive" };
        },
      },
    });

    async function readAll(connectionId: string) {
      const items: Array<typeof CertificateWithHolder.Type> = [];
      let cursor: string | null = null;
      do {
        const response = await harness.request(
          `/v1/certificates?limit=2${cursor ? `&cursor=${cursor}` : ""}`,
          { connection: connectionId },
        );
        assert.equal(response.status, 200, await response.clone().text());
        const page = Schema.decodeUnknownSync(CertificatePage)(
          await response.json(),
        );
        for (const item of page.items)
          items.push(Schema.decodeUnknownSync(CertificateWithHolder)(item));
        cursor = page.nextCursor;
      } while (cursor !== null);
      return items;
    }

    const seenByA = await readAll(connectionA);
    assert.deepEqual(
      seenByA.map((item) => item.number),
      ["APIA000001", "APIA000002", "APIA000003"],
    );
    assert.ok(seenByA.every((item) => item.location.id === locationA));
    assert.equal(seenByA[0]?.holder.firstName, "Sanne");

    const seenByB = await readAll(connectionB);
    assert.deepEqual(
      seenByB.map((item) => item.id),
      certificates.filter((c) => c.locationId === locationB).map((c) => c.id),
    );

    // A query string cannot name a location: it is an unknown parameter.
    const named = await harness.request(
      `/v1/certificates?locationId=${locationB}`,
      { connection: connectionA },
    );
    assert.equal(named.status, 400);

    // A well-formed cursor with a date that does not exist is refused like
    // any other bad cursor, before core (which would throw on it).
    const impossible = Buffer.from(
      JSON.stringify({
        v: 1,
        issuedAt: "2026-02-31T09:30:00.000000Z",
        id: randomUUID(),
        f: filterHash({}),
      }),
    ).toString("base64url");
    const refused = await harness.request(
      `/v1/certificates?cursor=${impossible}`,
      { connection: connectionA },
    );
    assert.equal(refused.status, 400, await refused.clone().text());
    assert.equal(
      ((await refused.json()) as { error?: { code?: string } }).error?.code,
      "validation_failed",
    );
  }));

test("curriculum falls back to handles for blank titles and breaks weight ties by handle", () =>
  withTestTransaction(async () => {
    const { curriculum, course } = await seed();
    const query = useQuery();
    await query
      .update(s.course)
      .set({ title: " \t " })
      .where(eq(s.course.id, course));
    const retired = new Date().toISOString();
    const modules = [
      "zulu",
      "alpha",
      "middle",
      "api-retired",
      "api-unlinked",
    ].map((handle) => ({
      id: randomUUID(),
      deletedAt: handle === "api-retired" ? retired : null,
      weight: handle === "middle" ? 1 : 2,
      title: " \t\u00a0 ",
      handle,
    }));
    await query.insert(s.module).values(modules);
    await query.insert(s.curriculumModule).values(
      modules.map((m) => ({
        moduleId: m.id,
        curriculumId: curriculum,
        deletedAt: m.handle === "api-unlinked" ? retired : null,
      })),
    );
    const skills = [
      "second",
      "first",
      "third",
      "api-retired",
      "api-unlinked",
    ].map((handle) => ({
      id: randomUUID(),
      deletedAt: handle === "api-retired" ? retired : null,
      weight: handle === "third" ? 1 : 2,
      title: " \t\u00a0 ",
      handle,
      type: "skill" as const,
    }));
    await query.insert(s.competency).values(skills);
    const occurrences = modules.flatMap((m) =>
      skills.map((k) => ({
        id: randomUUID(),
        curriculumId: curriculum,
        moduleId: m.id,
        competencyId: k.id,
        deletedAt: k.handle === "api-unlinked" ? retired : null,
        isRequired: k.deletedAt === null && k.handle !== "api-unlinked",
      })),
    );
    await query.insert(s.curriculumCompetency).values(occurrences);
    const h = await createHarness({ core: coreBridgeLayer });
    const response = await h.request(`/v1/curricula/${curriculum}`);
    const body = Schema.decodeUnknownSync(Curriculum)(await response.json());
    assert.equal(body.program.course.title, "api-course");
    assert.deepEqual(
      body.modules.map((m) => m.title),
      ["middle", "alpha", "zulu"],
    );
    for (const m of body.modules) {
      // The same shared skills have distinct IDs in each module.
      const expected = ["third", "first", "second"].map((handle) => {
        const skill = skills.find((item) => item.handle === handle);
        assert.ok(skill);
        const occurrence = occurrences.find(
          (row) => row.moduleId === m.id && row.competencyId === skill.id,
        );
        assert.ok(occurrence);
        return {
          id: occurrence.id,
          title: skill.handle,
          type: "skill",
          requirement: null,
        };
      });
      assert.equal(m.classification, "core");
      assert.deepEqual(m.competencies, expected);
    }
  }));

test("a full batch returns 50 distinct curricula in the single-read shape", () =>
  withTestTransaction(async () => {
    const { program } = await seed();
    const query = useQuery();
    const revisions = Array.from({ length: 50 }, (_, index) => ({
      id: randomUUID(),
      programId: program,
      revision: `batch-${index}`,
      startedAt: "2025-01-01",
    }));
    await query.insert(s.curriculum).values(revisions);

    const moduleId = randomUUID();
    await query
      .insert(s.module)
      .values({ id: moduleId, handle: "batch-module", weight: 1 });
    const skills = Array.from({ length: 20 }, (_, index) => ({
      id: randomUUID(),
      handle: `batch-skill-${index}`,
      weight: index,
      type: "skill" as const,
    }));
    await query.insert(s.competency).values(skills);
    await query
      .insert(s.curriculumModule)
      .values(revisions.map(({ id }) => ({ curriculumId: id, moduleId })));
    // 20 requirements of about 500 bytes approximate the observed median revision.
    const requirement =
      "Toon de manoeuvre onder wisselende omstandigheden. ".repeat(10);
    await query.insert(s.curriculumCompetency).values(
      revisions.flatMap(({ id }) =>
        skills.map((skill) => ({
          curriculumId: id,
          moduleId,
          competencyId: skill.id,
          isRequired: true,
          requirement,
        })),
      ),
    );

    const h = await createHarness({ core: coreBridgeLayer });
    const requestedIds = revisions.map(({ id }) => id).reverse();
    const response = await h.request(
      `/v1/curricula?ids=${requestedIds.join(",")}`,
    );
    assert.equal(response.status, 200);
    const { items, nextCursor } = Schema.decodeUnknownSync(CurriculumBatch)(
      await response.json(),
    );
    assert.deepEqual(items.map((item) => item.id).sort(), requestedIds.sort());
    const detail = await h.request(`/v1/curricula/${requestedIds[0]}`);
    assert.equal(detail.status, 200);
    assert.deepEqual(
      items.find((item) => item.id === requestedIds[0]),
      await detail.json(),
    );
    assert.equal(nextCursor, null);
  }));

test("curriculum lookup validates after authentication and keeps superseded revisions", () =>
  withTestTransaction(async () => {
    const { curriculum, program } = await seed();
    const query = useQuery();
    const hidden = [null, "2999-01-01", "2024-01-01"].map((startedAt, i) => ({
      id: randomUUID(),
      startedAt,
      programId: program,
      revision: String(i),
      deletedAt: i === 2 ? "2025-01-01" : null,
    }));
    const latest = randomUUID();
    await query.insert(s.curriculum).values([
      ...hidden,
      {
        id: latest,
        programId: program,
        revision: "latest",
        startedAt: "2025-02-01",
      },
    ]);
    const h = await createHarness({ core: coreBridgeLayer });
    const path = "/v1/curricula/";
    assert.equal((await h.request(`${path}bad/extra`)).status, 404);
    // Effect's router defaults to a maximum parameter length of 100.
    // The last two cases exercise the transport directly. A web server
    // can reject malformed percent encoding before it reaches this layer.
    for (const segment of [
      "bad",
      `${curriculum};`,
      `${curriculum};x`,
      "a".repeat(101),
      "%",
      "%FF",
    ]) {
      const url = path + segment;
      for (const token of [null, "unknown-token"]) {
        const denied = await h.request(url, { token });
        assert.equal(denied.status, 401);
        assert.equal((await denied.json()).error.code, "unauthorized");
      }
      assert.equal(
        (await h.request(url, { connection: randomUUID() })).status,
        403,
      );
      const bad = await h.request(url);
      assert.equal(bad.status, 400, segment);
      const { error } = await bad.json();
      assert.equal(error.code, "validation_failed");
      assert.equal(error.details[0].path, "path.id");
      assert.ok(bad.headers.has("X-RateLimit-Limit"));
    }
    for (const id of [randomUUID(), ...hidden.map((row) => row.id)]) {
      const response = await h.request(path + id);
      assert.equal(response.status, 404, await response.clone().text());
      assert.equal((await response.json()).error.code, "not_found");
      assert.ok(response.headers.has("X-RateLimit-Limit"));
    }
    const unknown = await h.request(`${path}${curriculum}?typo=1`);
    assert.equal(unknown.status, 400);
    const { error } = await unknown.json();
    assert.equal(error.code, "validation_failed");
    assert.equal(error.details[0].path, "query.typo");
    const response = await h.request(path + curriculum);
    assert.equal(response.status, 200, await response.clone().text());
    const body = Schema.decodeUnknownSync(Curriculum)(await response.json());
    assert.equal(body.program.id, program);
    assert.equal(body.gearTypes[0]?.title, "Valk");

    const absent = [randomUUID(), ...hidden.map((row) => row.id)];
    const batch = await h.request(
      `/v1/curricula?ids=${[latest, ...absent, curriculum, latest.toUpperCase()].join(",")}`,
      { connection: ids.connectionNoScope },
    );
    assert.equal(batch.status, 200);
    const latestDetail = await (await h.request(path + latest)).json();
    const { items, nextCursor } = Schema.decodeUnknownSync(CurriculumBatch)(
      await batch.json(),
    );
    assert.equal(nextCursor, null);
    assert.equal(items.length, 2);
    assert.deepEqual(
      new Map(items.map((item) => [item.id, item])),
      new Map([
        [latest, latestDetail],
        [curriculum, body],
      ]),
    );
    const empty = await h.request(`/v1/curricula?ids=${absent.join(",")}`);
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), { items: [], nextCursor: null });
    assert.equal(
      (
        await h.request(`/v1/curricula?ids=${curriculum}`, {
          connection: ids.connectionRevoked,
        })
      ).status,
      403,
    );
  }));

test("individual diplomas keep distinct awards including merge duplicates", () =>
  withTestTransaction(async () => {
    const {
      curriculum,
      studentCurriculum,
      certificates,
      locationA,
      program,
      course,
    } = await seed(useQuery(), 3);
    const query = useQuery();
    // Display order differs from both insertion and alphabetical order.
    // The second diploma includes the tied pair after the profile merge.
    const modules = [
      { id: randomUUID(), title: "Basis", handle: "api-zeilen", weight: 1 },
      {
        id: randomUUID(),
        title: "Handeling",
        handle: "api-handeling",
        weight: 2,
      },
      {
        id: randomUUID(),
        title: "Wedstrijdzeilen",
        handle: "api-wedstrijd",
        weight: 2,
      },
    ];
    await query.insert(s.module).values([...modules].reverse());
    await query
      .insert(s.curriculumModule)
      .values(
        modules.map((m) => ({ moduleId: m.id, curriculumId: curriculum })),
      );
    const skills = [0, 0, 1, 2].map((index, weight) => ({
      id: randomUUID(),
      handle: `skill-${weight}`,
      weight,
      type: "skill" as const,
      module: modules[index],
    }));
    await query
      .insert(s.competency)
      .values(skills.map(({ module: _, ...skill }) => skill));
    const links = skills.map((skill, i) => ({
      id: randomUUID(),
      curriculumId: curriculum,
      moduleId: skill.module?.id ?? "",
      competencyId: skill.id,
      isRequired: i !== 3,
      requirement: i === 0 ? null : "Kan zelfstandig varen.",
    }));
    await query.insert(s.curriculumCompetency).values(links);
    await query.insert(s.studentCompletedCompetency).values(
      links.map((link, i) => ({
        studentCurriculumId: studentCurriculum,
        competencyId: link.id,
        certificateId: certificates[i === 3 ? 1 : 0]?.id ?? "",
      })),
    );
    const h = await createHarness({
      core: coreBridgeLayer,
      ports: {
        resolveConnection: async ({ connectionId }) => ({
          status: "active",
          connection: connection(connectionId, {
            id: locationA,
            handle: "school",
          }),
        }),
      },
    });
    // A replacement revision and a higher level change discovery only.
    const replacement = randomUUID();
    await query.insert(s.curriculum).values({
      id: replacement,
      programId: program,
      revision: "replacement",
      startedAt: "2025-03-01",
    });
    const level = await seedDegree(4);
    const higher = randomUUID();
    const revision = randomUUID();
    await query.insert(s.program).values({
      id: higher,
      courseId: course,
      degreeId: level,
      handle: "higher",
    });
    await query.insert(s.curriculum).values({
      id: revision,
      programId: higher,
      revision: "replacement",
      startedAt: "2025-03-01",
    });
    const race = links[3];
    assert.ok(race);
    await query
      .insert(s.curriculumModule)
      .values({ curriculumId: revision, moduleId: race.moduleId });
    await query.insert(s.curriculumCompetency).values({
      ...race,
      id: randomUUID(),
      curriculumId: revision,
      requirement: "Kan een wedstrijd zelfstandig voorbereiden.",
      isRequired: true,
    });
    const options = Schema.decodeUnknownSync(ProgramPage)(
      await (await h.request("/v1/programs?course=api-course")).json(),
    );
    assert.deepEqual(
      options.items.map((item) => item.curriculumId),
      [replacement, revision],
    );
    const higherDetail = Schema.decodeUnknownSync(Curriculum)(
      await (await h.request(`/v1/curricula/${revision}`)).json(),
    );
    assert.equal(higherDetail.modules[0]?.id, race.moduleId);
    assert.equal(higherDetail.modules[0]?.classification, "core");
    assert.equal(
      higherDetail.modules[0]?.competencies[0]?.requirement,
      "Kan een wedstrijd zelfstandig voorbereiden.",
    );
    for (const token of ["app-a", "app-a-narrow"]) {
      const response = await h.request("/v1/certificates", { token });
      assert.equal(response.status, 200, await response.clone().text());
      const { items } = Schema.decodeUnknownSync(CertificatePage)(
        await response.json(),
      );
      assert.deepEqual(
        items.map((item) => item.moduleIds),
        [modules.slice(0, 2).map((m) => m.id), [modules[2]?.id], []],
      );
      assert.ok(items.every((item) => item.curriculumId === curriculum));
    }
    // A profile merge can retain the same competency on two diplomas.
    // Handeling has a single competency, so losing either row loses the award.
    const shared = links[2];
    const second = certificates[1];
    assert.ok(shared && second);
    await query.insert(s.studentCompletedCompetency).values({
      studentCurriculumId: studentCurriculum,
      competencyId: shared.id,
      certificateId: second.id,
      isMergeConflictDuplicate: true,
    });
    const merged = Schema.decodeUnknownSync(CertificatePage)(
      await (await h.request("/v1/certificates")).json(),
    );
    assert.deepEqual(
      merged.items.map((item) => item.moduleIds),
      [
        modules.slice(0, 2).map((m) => m.id),
        modules.slice(1).map((m) => m.id),
        [],
      ],
    );
    for (const item of merged.items) {
      const diploma = await Certificate.byId(item.id);
      const individualModules = new Set(
        diploma.completedCompetencies.map(
          (row) => row.curriculum_competency.moduleId,
        ),
      );
      assert.deepEqual(new Set(item.moduleIds), individualModules);
    }
    const detail = Schema.decodeUnknownSync(Curriculum)(
      await (await h.request(`/v1/curricula/${curriculum}`)).json(),
    );
    assert.deepEqual(
      detail.modules.map((m) => m.id),
      modules.map((m) => m.id),
    );
    assert.deepEqual(
      detail.modules.map((m) => m.classification),
      ["core", "core", "elective"],
    );
    assert.equal(detail.modules[0]?.competencies[0]?.requirement, null);
    assert.equal(
      detail.modules[2]?.competencies[0]?.requirement,
      "Kan zelfstandig varen.",
    );
    // A real empty diploma was returned above. Evidence belonging to a
    // different enrolment on the same revision must never look empty.
    const [original] = await query
      .select()
      .from(s.studentCurriculum)
      .where(eq(s.studentCurriculum.id, studentCurriculum));
    assert.ok(original);
    const other = randomUUID();
    const personId = randomUUID();
    await query.insert(s.person).values({ id: personId, firstName: "Other" });
    await query.insert(s.studentCurriculum).values({
      id: other,
      personId,
      curriculumId: curriculum,
      gearTypeId: original.gearTypeId,
    });
    const moveEvidence = (id: string) =>
      query
        .update(s.studentCompletedCompetency)
        .set({ studentCurriculumId: id })
        .where(eq(s.studentCompletedCompetency.competencyId, race.id));
    await moveEvidence(other);
    const broken = await h.request("/v1/certificates");
    assert.equal(broken.status, 500);
    assert.equal((await broken.json()).error.code, "internal_error");
    assert.equal((await h.request("/v1/certificates?limit=1")).status, 200);
    await moveEvidence(studentCurriculum);
    await query
      .update(s.curriculum)
      .set({ startedAt: null })
      .where(eq(s.curriculum.id, curriculum));
    assert.equal((await h.request("/v1/certificates")).status, 500);
  }));

test("programme discovery is connection gated, current and paged within a course", () =>
  withTestTransaction(async () => {
    const query = useQuery();
    // In this rollback-only transaction, isolate the unfiltered walk from
    // other published programmes so it always needs just five requests.
    await query
      .update(s.curriculum)
      .set({ startedAt: null })
      .where(isNotNull(s.curriculum.startedAt));
    const { course, program, curriculum, degree, discipline } = await seed();
    const otherCourse = randomUUID();
    const otherProgram = randomUUID();
    await query.insert(s.course).values({
      id: otherCourse,
      handle: "api-other-course",
      disciplineId: discipline,
    });
    await query.insert(s.program).values({
      id: otherProgram,
      handle: "api-other-program",
      courseId: otherCourse,
      degreeId: degree,
    });
    await query.insert(s.curriculum).values({
      programId: otherProgram,
      revision: "1",
      startedAt: "2025-01-01",
    });
    const revisions = ["2026-01-01", "2026-01-01", "2999-01-01", null].map(
      (startedAt, i) => ({
        id: randomUUID(),
        startedAt,
        revision: String(i),
        programId: program,
      }),
    );
    await query.insert(s.curriculum).values(revisions);
    const current = revisions
      .slice(0, 2)
      .map((row) => row.id)
      .sort()
      .at(-1);
    const expected: string[] = [program];
    for (const rang of [4, 5]) {
      const sameRank: string[] = [];
      const degreeId = await seedDegree(rang);
      for (const suffix of rang === 4 ? ["a", "b"] : ["a"]) {
        const programId = randomUUID();
        sameRank.push(programId);
        await query.insert(s.program).values({
          id: programId,
          courseId: course,
          degreeId,
          handle: `program-${rang}-${suffix}`,
        });
        await query
          .insert(s.curriculum)
          .values({ programId, revision: "1", startedAt: "2025-01-01" });
      }
      expected.push(...sameRank.sort());
    }
    const h = await createHarness({ core: coreBridgeLayer });
    const page = async (path: string, connectionId = ids.connectionNoScope) => {
      const response = await h.request(path, { connection: connectionId });
      assert.equal(response.status, 200, await response.clone().text());
      return Schema.decodeUnknownSync(ProgramPage)(await response.json());
    };
    const url = "/v1/programs?course=api-course";
    const first = await page(`${url}&limit=2`);
    assert.equal(first.items[0]?.curriculumId, current);
    assert.ok(first.nextCursor);
    const next = await page(`${url}&limit=3&cursor=${first.nextCursor}`);
    assert.equal(next.nextCursor, null);
    const all = [...first.items, ...next.items];
    assert.deepEqual(
      all.map((item) => item.degree.rank),
      [1, 4, 4, 5],
    );
    assert.deepEqual(
      all.map((item) => item.isConsumer),
      [true, true, true, false],
    );
    assert.deepEqual(
      all.map((item) => item.id),
      expected,
    );
    assert.deepEqual((await page(url, ids.connectionB)).items, all);

    // One item per page forces a cursor across the course boundary.
    if (otherCourse < course) expected.unshift(otherProgram);
    else expected.push(otherProgram);
    let cursor: string | null = null;
    for (const [index, id] of expected.entries()) {
      const result = await page(
        `/v1/programs?limit=1${cursor ? `&cursor=${cursor}` : ""}`,
      );
      assert.equal(result.items.length, 1);
      assert.equal(result.items[0]?.id, id);
      cursor = result.nextCursor;
      if (index < expected.length - 1) assert.ok(cursor);
    }
    assert.equal(cursor, null);

    const malformed = await h.request("/v1/programs?course=a%00b");
    assert.equal(malformed.status, 400);
    const { error } = await malformed.json();
    assert.equal(error.code, "validation_failed");
    assert.equal(error.details[0].path, "query.course");
    assert.deepEqual((await page("/v1/programs?course=API-course")).items, []);
    for (const path of [
      "/v1/programs?course=",
      "/v1/programs?cursor=bad",
      `/v1/programs?cursor=${first.nextCursor}`,
      `/v1/certificates?cursor=${first.nextCursor}`,
    ]) {
      assert.equal((await h.request(path)).status, 400, path);
    }
    for (const path of ["/v1/programs", `/v1/curricula/${curriculum}`]) {
      assert.equal(
        (await h.request(path, { connection: ids.connectionNoScope })).status,
        200,
      );
      assert.equal(
        (await h.request(path, { connection: ids.connectionRevoked })).status,
        403,
      );
      assert.equal((await h.request(path, { connection: null })).status, 400);
    }
  }));
