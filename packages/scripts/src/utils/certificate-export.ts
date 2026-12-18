import { lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { schema as s, type Transaction } from "@nawadi/db";
import {
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

const uuid = z.string().uuid();
const nonEmptyString = z.string().refine((value) => value.trim().length > 0);
const date = z.string().date();
const dateTime = z.string().datetime({ offset: true });
const titledResource = z
  .object({
    handle: nonEmptyString,
    title: nonEmptyString,
  })
  .strict();

export const certificateResourceSchema = z
  .object({
    id: uuid,
    issuedAt: z.string().datetime(),
    title: nonEmptyString,
    location: z
      .object({ id: uuid, handle: nonEmptyString, name: nonEmptyString })
      .strict(),
    course: titledResource,
    degree: titledResource.extend({ rank: z.number().int() }),
    discipline: titledResource,
    gearType: titledResource,
    ageGroup: titledResource.nullable(),
    holder: z
      .object({
        id: uuid,
        firstName: z.string(),
        lastNamePrefix: nonEmptyString.nullable(),
        lastName: nonEmptyString.nullable(),
        dateOfBirth: date.nullable(),
      })
      .strict(),
    number: z.string().length(10),
  })
  .strict();

export class CertificateExportError extends Error {}

function utcTimestamp(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

// Output keeps the stored microseconds, always as six digits, so the text
// sorts like the instants. parseDate relies on utcTimestamp's millisecond shape.
function utcTimestampWithMicros(value: string) {
  const utc = utcTimestamp(value);
  if (!utc) return null;
  const micros = /\.(\d{1,6})/.exec(value)?.[1]?.padEnd(6, "0") ?? "000000";
  return `${utc.slice(0, 19)}.${micros}Z`;
}

function parseDate(value: string, option: string) {
  if (!value.startsWith("0000") && date.safeParse(value).success) {
    return `${value}T00:00:00.000Z`;
  }

  const utc = dateTime.safeParse(value).success ? utcTimestamp(value) : null;
  if (
    !utc ||
    utc.startsWith("+") ||
    utc.startsWith("-") ||
    utc.startsWith("0000")
  ) {
    throw new CertificateExportError(
      `${option} must be an ISO date or an ISO date-time with a UTC offset.`,
    );
  }

  // Keep sub-millisecond precision for the database bounds. PostgreSQL
  // stores microseconds and would round anything finer, moving the bound.
  const fraction = /\.(\d{3}\d+)/.exec(value)?.[1];
  if (fraction && /[1-9]/.test(fraction.slice(6))) {
    throw new CertificateExportError(
      `${option} cannot be more precise than microseconds.`,
    );
  }
  if (fraction)
    return `${utc.slice(0, -4)}${fraction.replace(/0+$/, "").padEnd(3, "0")}Z`;
  return utc;
}

const cliOptions = {
  help: { type: "boolean", short: "h" },
  location: { type: "string", multiple: true },
  "issued-after": { type: "string" },
  "issued-before": { type: "string" },
  out: { type: "string" },
} as const;

export function parseExportOptions(args: string[], now = new Date()) {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof cliOptions }>>;
  try {
    parsed = parseArgs({
      args: args[0] === "--" ? args.slice(1) : args,
      options: cliOptions,
    });
  } catch {
    throw new CertificateExportError(
      "Unknown argument or missing option value. See --help.",
    );
  }
  const { values } = parsed;
  if (values.help) return { help: true } as const;

  const locations = (values.location ?? []).flatMap((value) =>
    value.split(",").map((handle) => handle.trim()),
  );
  if (!locations.length || locations.some((handle) => !handle)) {
    throw new CertificateExportError(
      "At least one --location handle is required. Location handles cannot be empty.",
    );
  }
  if (values["issued-after"] === undefined) {
    throw new CertificateExportError("--issued-after is required.");
  }
  const issuedAfter = parseDate(values["issued-after"], "--issued-after");
  const issuedBefore =
    values["issued-before"] === undefined
      ? now.toISOString()
      : parseDate(values["issued-before"], "--issued-before");
  if (issuedAfter.slice(0, -1) >= issuedBefore.slice(0, -1)) {
    throw new CertificateExportError(
      "--issued-after must be earlier than --issued-before.",
    );
  }
  if (values.out === "")
    throw new CertificateExportError("--out cannot be empty.");

  return {
    help: false,
    locations: [...new Set(locations)],
    issuedAfter,
    issuedBefore,
    out: values.out,
    now,
  } as const;
}

export function defaultExportPath(now: Date, home = homedir()) {
  const timestamp = now.toISOString().replaceAll(/[-:]|\.\d{3}/g, "");
  return path.join(home, "nwd-exports", `certificates-${timestamp}.json`);
}

export function hasErrorCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

async function resolveOutputDirectory(directory: string): Promise<string> {
  try {
    return await realpath(directory);
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) throw error;
    // A missing directory can be created. A dangling symlink must be refused.
    if (await entryExists(directory)) {
      throw new CertificateExportError(
        "The output directory contains an unresolved symlink.",
      );
    }
    return path.join(
      await resolveOutputDirectory(path.dirname(directory)),
      path.basename(directory),
    );
  }
}

async function entryExists(file: string) {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return false;
    throw error;
  }
}

// Resolve from the script's location so invocation from another directory is safe.
const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));

async function assertOutsideRepository(canonical: string, root: string) {
  const relative = path.relative(await realpath(root), canonical);
  if (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  ) {
    throw new CertificateExportError(
      "Refusing to write an export inside the git working tree.",
    );
  }
}

// Checks where a written file really is, after a directory on its path may
// have been replaced between the guard and the write.
export async function assertWrittenOutsideRepository(
  file: string,
  root = repositoryRoot,
) {
  await assertOutsideRepository(await realpath(file), root);
}

export async function guardOutputPath(output: string, root = repositoryRoot) {
  const absolute = path.resolve(output);
  const canonical = path.join(
    await resolveOutputDirectory(path.dirname(absolute)),
    path.basename(absolute),
  );
  await assertOutsideRepository(canonical, root);
  if (await entryExists(canonical)) {
    throw new CertificateExportError(
      "Refusing to overwrite an existing output file.",
    );
  }
  return canonical;
}

export type CertificateExportRow = Awaited<
  ReturnType<typeof queryCertificateExport>
>["rows"][number];

function nullableText(value: string | null) {
  return value?.trim() || null;
}

function withTitle({
  handle,
  title,
}: {
  handle: string;
  title: string | null;
}) {
  return { handle, title: nullableText(title) ?? handle };
}

export function mapCertificate(row: CertificateExportRow) {
  const course = withTitle(row.course);
  const degree = { ...withTitle(row.degree), rank: row.degree.rank };
  const result = certificateResourceSchema.safeParse({
    id: row.id,
    issuedAt:
      row.issuedAt === null ? null : utcTimestampWithMicros(row.issuedAt),
    title: `${course.title} ${degree.title}`,
    location: {
      id: row.location.id,
      handle: row.location.handle,
      name: nullableText(row.location.name) ?? row.location.handle,
    },
    course,
    degree,
    discipline: withTitle(row.discipline),
    gearType: withTitle(row.gearType),
    // A course without an age category has no joined row.
    ageGroup: row.ageGroup?.handle ? withTitle(row.ageGroup) : null,
    holder: {
      id: row.holder.id,
      firstName: row.holder.firstName.trim(),
      lastNamePrefix: nullableText(row.holder.lastNamePrefix),
      lastName: nullableText(row.holder.lastName),
      dateOfBirth: nullableText(row.holder.dateOfBirth),
    },
    number: row.number,
  });
  if (!result.success) {
    const id = uuid.safeParse(row.id).success ? row.id : "(invalid UUID)";
    const field = result.error.issues[0]?.path.join(".") || "(resource)";
    throw new CertificateExportError(
      `Certificate ${id} failed validation at ${field}.`,
    );
  }
  return result.data;
}

export function getCoursesWithMultipleAgeGroups(rows: CertificateExportRow[]) {
  return [
    ...new Set(
      rows
        .filter((row) => (row.ageGroup?.count ?? 0) > 1)
        .map((row) => row.course.handle),
    ),
  ].sort();
}

export async function queryCertificateExport(
  tx: Transaction,
  {
    locations,
    issuedAfter,
    issuedBefore,
  }: {
    locations: readonly string[];
    issuedAfter: string;
    issuedBefore: string;
  },
) {
  const requestedLocations = await tx
    .select({
      id: s.location.id,
      handle: s.location.handle,
      name: s.location.name,
    })
    .from(s.location)
    .where(
      and(inArray(s.location.handle, locations), isNull(s.location.deletedAt)),
    );
  // The location handle has a unique index.
  const foundHandles = new Set(requestedLocations.map(({ handle }) => handle));
  const unknown = locations.filter((handle) => !foundHandles.has(handle));
  if (unknown.length) {
    throw new CertificateExportError(
      `Unknown location handles: ${unknown.map((handle) => JSON.stringify(handle)).join(", ")}.`,
    );
  }

  const inWindow = and(
    inArray(
      s.certificate.locationId,
      requestedLocations.map(({ id }) => id),
    ),
    isNull(s.certificate.deletedAt),
    isNotNull(s.certificate.issuedAt),
    gte(s.certificate.issuedAt, issuedAfter),
    lt(s.certificate.issuedAt, issuedBefore),
  );
  const now = sql`now()`;
  const exclusions = await tx
    .select({ locationId: s.certificate.locationId, count: count() })
    .from(s.certificate)
    .where(
      and(
        inWindow,
        or(
          isNull(s.certificate.visibleFrom),
          gt(s.certificate.visibleFrom, now),
        ),
      ),
    )
    .groupBy(s.certificate.locationId);

  const parentCategory = alias(s.category, "parent_category");
  const ageGroup = tx
    .select({
      handle: s.category.handle,
      title: s.category.title,
      count: sql<number>`count(*) over ()`
        .mapWith(Number)
        .as("age_group_count"),
    })
    .from(s.courseCategory)
    .innerJoin(s.category, eq(s.category.id, s.courseCategory.categoryId))
    .innerJoin(
      parentCategory,
      eq(parentCategory.id, s.category.parentCategoryId),
    )
    .where(
      and(
        eq(s.courseCategory.courseId, s.course.id),
        eq(parentCategory.handle, "leeftijdscategorie"),
      ),
    )
    .orderBy(asc(s.category.weight), asc(s.category.handle))
    .limit(1)
    .as("age_group");

  const rows = await tx
    .select({
      id: s.certificate.id,
      issuedAt: s.certificate.issuedAt,
      location: {
        id: s.location.id,
        handle: s.location.handle,
        name: s.location.name,
      },
      course: { handle: s.course.handle, title: s.course.title },
      degree: {
        handle: s.degree.handle,
        title: s.degree.title,
        rank: s.degree.rang,
      },
      discipline: { handle: s.discipline.handle, title: s.discipline.title },
      gearType: { handle: s.gearType.handle, title: s.gearType.title },
      ageGroup: {
        handle: ageGroup.handle,
        title: ageGroup.title,
        count: ageGroup.count,
      },
      holder: {
        id: s.person.id,
        firstName: s.person.firstName,
        lastNamePrefix: s.person.lastNamePrefix,
        lastName: s.person.lastName,
        dateOfBirth: s.person.dateOfBirth,
      },
      number: s.certificate.handle,
    })
    .from(s.certificate)
    .innerJoin(s.location, eq(s.location.id, s.certificate.locationId))
    .innerJoin(
      s.studentCurriculum,
      eq(s.studentCurriculum.id, s.certificate.studentCurriculumId),
    )
    .innerJoin(
      s.curriculum,
      eq(s.curriculum.id, s.studentCurriculum.curriculumId),
    )
    .innerJoin(s.program, eq(s.program.id, s.curriculum.programId))
    .innerJoin(s.course, eq(s.course.id, s.program.courseId))
    .innerJoin(s.degree, eq(s.degree.id, s.program.degreeId))
    .innerJoin(s.discipline, eq(s.discipline.id, s.course.disciplineId))
    .innerJoin(s.gearType, eq(s.gearType.id, s.studentCurriculum.gearTypeId))
    .innerJoin(s.person, eq(s.person.id, s.studentCurriculum.personId))
    .leftJoinLateral(ageGroup, sql`true`)
    .where(and(inWindow, lte(s.certificate.visibleFrom, now)))
    .orderBy(asc(s.certificate.issuedAt), asc(s.certificate.id));

  return { rows, locations: requestedLocations, exclusions };
}
