// Database fixtures for the tests that run against PGURI. Not exported
// from the package. Call inside a test transaction.
import { randomUUID } from "node:crypto";

import { useQuery } from "@nawadi/core";
import { schema as s } from "@nawadi/db";
import { sql } from "drizzle-orm";

/** Two locations, one holder, and certificates of both locations. */
export async function seedCertificates() {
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
