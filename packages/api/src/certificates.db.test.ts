// Runs the transport against the database (PGURI), with the real core
// bridge and fakes only for the token and connection ports.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import { CertificatePage, CertificateWithHolder } from "@nawadi/api-contract";
import { useQuery, withTestTransaction } from "@nawadi/core";
import { schema as s } from "@nawadi/db";
import { sql } from "drizzle-orm";
import { Schema } from "effect";

import { coreBridgeLayer } from "./core-bridge.ts";
import type { ResolvedConnection } from "./ports.ts";
import {
  BOTH_SCOPES,
  createHarness,
  disposeHarnesses,
} from "./test-harness.ts";

after(disposeHarnesses);

/** Two locations, one holder, and certificates of both locations. */
async function seed() {
  const query = useQuery();
  const id = () => randomUUID();
  const locationA = id();
  const locationB = id();
  const person = id();
  const [
    discipline,
    course,
    degree,
    program,
    curriculum,
    gearType,
    studentCurriculum,
  ] = [id(), id(), id(), id(), id(), id(), id()];
  await query.insert(s.location).values([
    { id: locationA, handle: "api-school-a", name: "School A" },
    { id: locationB, handle: "api-school-b", name: "School B" },
  ]);
  await query.insert(s.person).values({
    id: person,
    firstName: "Sanne",
    lastNamePrefix: "van der",
    lastName: "Bergkamp",
    dateOfBirth: "2014-03-09",
  });
  await query.insert(s.discipline).values({
    id: discipline,
    handle: "api-discipline",
    title: "Zeilen",
    weight: 1,
  });
  await query.insert(s.course).values({
    id: course,
    handle: "api-course",
    title: "Kielboot",
    disciplineId: discipline,
  });
  await query
    .insert(s.degree)
    .values({ id: degree, handle: "api-degree", rang: 1 });
  await query.insert(s.program).values({
    id: program,
    handle: "api-program",
    courseId: course,
    degreeId: degree,
  });
  await query
    .insert(s.curriculum)
    .values({ id: curriculum, programId: program, revision: "api-revision" });
  await query
    .insert(s.gearType)
    .values({ id: gearType, handle: "api-gear", title: "Valk" });
  await query
    .insert(s.curriculumGearLink)
    .values({ curriculumId: curriculum, gearTypeId: gearType });
  await query.insert(s.studentCurriculum).values({
    id: studentCurriculum,
    personId: person,
    curriculumId: curriculum,
    gearTypeId: gearType,
  });
  const certificates = [
    {
      locationId: locationA,
      issuedAt: "2026-05-01T09:30:00.000001Z",
      handle: "APIA000001",
    },
    {
      locationId: locationA,
      issuedAt: "2026-05-01T09:30:00.000002Z",
      handle: "APIA000002",
    },
    {
      locationId: locationA,
      issuedAt: "2026-05-01T09:30:00.000003Z",
      handle: "APIA000003",
    },
    {
      locationId: locationB,
      issuedAt: "2026-05-01T09:30:00.000002Z",
      handle: "APIB000001",
    },
  ].map((certificate) => ({
    ...certificate,
    id: id(),
    studentCurriculumId: studentCurriculum,
    visibleFrom: sql`now()`,
  }));
  await query.insert(s.certificate).values(certificates);
  return { locationA, locationB, certificates };
}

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
  }));
