import { schema as s } from "@nawadi/db";
import {
  and,
  asc,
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
import { useQuery } from "../../contexts/index.ts";
import {
  jsonAggBuildObject,
  jsonBuildObject,
  uuidSchema,
  withZod,
  wrapQuery,
} from "../../utils/index.ts";

/**
 * The largest page `listIssued` reads in one query. API v1 asks for at most
 * 100; the certificate export reads 1,000 at a time, so a large school's
 * season (about 1,000 certificates) is one or two queries while one page
 * stays small in memory.
 */
export const LIST_ISSUED_MAX_LIMIT = 1000;

/**
 * An instant with an offset and at most six fractional digits. PostgreSQL
 * keeps microseconds and would round a finer value, which would move a bound
 * or a keyset position. It is passed to PostgreSQL as text, never through a
 * `Date`, which would drop the last three digits.
 */
const instantSchema = z
  .string()
  .datetime({ offset: true })
  .refine((value) => !/\.\d{7,}/.test(value), {
    message: "At most six fractional digits",
  })
  // PostgreSQL accepts offsets up to ±15:59 and refuses 60 minutes or more.
  .refine(
    (value) => {
      const offset = /([+-])(\d{2}):?(\d{2})$/.exec(value);
      return (
        offset === null || (Number(offset[2]) <= 15 && Number(offset[3]) <= 59)
      );
    },
    { message: "An offset between -15:59 and +15:59" },
  );

/**
 * The position after which a page starts: the `issuedAt` and `id` of the last
 * certificate of the previous page, as returned in `nextAfter`.
 */
export interface IssuedCertificateKey {
  /** UTC, six fractional digits, for example `2026-05-01T09:30:00.123456Z`. */
  issuedAt: string;
  id: string;
}

/**
 * An issued certificate in the shape of the API resource, with the holder's
 * personal data and the number (the full variant of `Certificate` in
 * `@nawadi/api-contract`). Titles and names are trimmed and fall back to the
 * handle when none is stored, so they are never empty.
 */
export interface IssuedCertificate {
  id: string;
  /** UTC, six fractional digits, for example `2026-05-01T09:30:00.123456Z`. */
  issuedAt: string;
  /** The course title, a space, and the degree title. */
  title: string;
  location: { id: string; handle: string; name: string };
  course: { handle: string; title: string };
  discipline: { handle: string; title: string };
  gearType: { handle: string; title: string };
  degree: { handle: string; title: string; rank: number };
  /**
   * Every category of the course, with its type (the parent category, `null`
   * when it has none). Ordered by type weight, type handle, category weight
   * and category handle; categories without a type come last.
   */
  categories: Array<{
    type: { handle: string; title: string } | null;
    handle: string;
    title: string;
  }>;
  holder: {
    id: string;
    firstName: string;
    lastNamePrefix: string | null;
    lastName: string | null;
    /** `YYYY-MM-DD`. */
    dateOfBirth: string | null;
  };
  /** The 10-character certificate number. */
  number: string;
}

export interface IssuedCertificatePage {
  /** Sorted by `issuedAt` ascending, then `id`. At most `limit` items. */
  items: IssuedCertificate[];
  /**
   * The key of the last item when another page follows: pass it as `after`
   * to read that page. `null` on the last page.
   */
  nextAfter: IssuedCertificateKey | null;
}

/** The raw row of the query, before trimming and fallbacks. */
export interface IssuedCertificateRow {
  id: string;
  issuedAt: string;
  location: { id: string; handle: string; name: string | null };
  course: { handle: string; title: string | null };
  discipline: { handle: string; title: string | null };
  gearType: { handle: string; title: string | null };
  degree: { handle: string; title: string | null; rank: number };
  categories: Array<{
    type: { handle: string; title: string | null } | null;
    handle: string;
    title: string | null;
  }>;
  holder: {
    id: string;
    firstName: string;
    lastNamePrefix: string | null;
    lastName: string | null;
    dateOfBirth: string | null;
  };
  number: string;
}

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

/**
 * Applies the trimming and fallback rules to a row. Field order follows the
 * contract's `CertificateWithHolder`.
 */
export function toIssuedCertificate(
  row: IssuedCertificateRow,
): IssuedCertificate {
  const course = withTitle(row.course);
  const degree = { ...withTitle(row.degree), rank: row.degree.rank };
  return {
    id: row.id,
    issuedAt: row.issuedAt,
    title: `${course.title} ${degree.title}`,
    location: {
      id: row.location.id,
      handle: row.location.handle,
      name: nullableText(row.location.name) ?? row.location.handle,
    },
    course,
    discipline: withTitle(row.discipline),
    gearType: withTitle(row.gearType),
    degree,
    categories: row.categories.map((category) => ({
      type: category.type ? withTitle(category.type) : null,
      ...withTitle(category),
    })),
    holder: {
      id: row.holder.id,
      firstName: row.holder.firstName.trim(),
      lastNamePrefix: nullableText(row.holder.lastNamePrefix),
      lastName: nullableText(row.holder.lastName),
      dateOfBirth: nullableText(row.holder.dateOfBirth),
    },
    number: row.number,
  };
}

/**
 * The visibility rule for issued certificates: not deleted (withdrawn), issued,
 * and visible from a moment that has passed. `now()` is the start of the
 * transaction, so every page of one snapshot applies the same moment.
 */
const issuedAndVisible = () =>
  and(
    isNull(s.certificate.deletedAt),
    isNotNull(s.certificate.issuedAt),
    lte(s.certificate.visibleFrom, sql`now()`),
  );

/**
 * Lists the issued, not withdrawn, already visible certificates of the given
 * locations, one page at a time.
 *
 * - `issuedAfter` is inclusive and `issuedBefore` exclusive, as the API's
 *   query parameters of the same name.
 * - Paging is by keyset on `(issued_at, id)`: pass `nextAfter` of the
 *   previous page as `after`. The key travels as text with six fractional
 *   digits, so certificates one microsecond apart are neither skipped nor
 *   repeated.
 * - It reads through `useQuery()`, so it runs inside the caller's
 *   transaction. Read every page in one repeatable-read transaction to get one
 *   consistent snapshot.
 * - It always reads the holder's personal data and the number. A caller
 *   without the right to show them drops them.
 */
export const listIssued = wrapQuery(
  "certificate.listIssued",
  withZod(
    z.object({
      locationIds: z.array(uuidSchema).nonempty(),
      issuedAfter: instantSchema.optional(),
      issuedBefore: instantSchema.optional(),
      after: z.object({ issuedAt: instantSchema, id: uuidSchema }).optional(),
      limit: z.number().int().min(1).max(LIST_ISSUED_MAX_LIMIT),
    }),
    async ({
      locationIds,
      issuedAfter,
      issuedBefore,
      after,
      limit,
    }): Promise<IssuedCertificatePage> => {
      const query = useQuery();

      // The type of a category is its parent category. The aggregate
      // returns one row per course, `[]` when the course has no categories.
      const parentCategory = alias(s.category, "parent_category");
      const courseCategories = query
        .select({
          categories: jsonAggBuildObject(
            {
              type: sql<{
                handle: string;
                title: string | null;
              } | null>`case when ${parentCategory.id} is null then null else ${jsonBuildObject(
                { handle: parentCategory.handle, title: parentCategory.title },
              )} end`,
              handle: s.category.handle,
              title: s.category.title,
            },
            {
              // Ascending order puts nulls last, so categories without a
              // type come after every type.
              orderBy: [
                { colName: parentCategory.weight, direction: "ASC" },
                { colName: parentCategory.handle, direction: "ASC" },
                { colName: s.category.weight, direction: "ASC" },
                { colName: s.category.handle, direction: "ASC" },
              ],
            },
          ).as("categories"),
        })
        .from(s.courseCategory)
        .innerJoin(s.category, eq(s.category.id, s.courseCategory.categoryId))
        .leftJoin(
          parentCategory,
          eq(parentCategory.id, s.category.parentCategoryId),
        )
        .where(eq(s.courseCategory.courseId, s.course.id))
        .as("course_categories");

      const rows = await query
        .select({
          id: s.certificate.id,
          // Formatted by PostgreSQL so all six fractional digits survive.
          issuedAt: sql<string>`to_char(${s.certificate.issuedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
          location: {
            id: s.location.id,
            handle: s.location.handle,
            name: s.location.name,
          },
          course: { handle: s.course.handle, title: s.course.title },
          discipline: {
            handle: s.discipline.handle,
            title: s.discipline.title,
          },
          gearType: { handle: s.gearType.handle, title: s.gearType.title },
          degree: {
            handle: s.degree.handle,
            title: s.degree.title,
            rank: s.degree.rang,
          },
          categories: courseCategories.categories,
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
        .innerJoin(
          s.gearType,
          eq(s.gearType.id, s.studentCurriculum.gearTypeId),
        )
        .innerJoin(s.person, eq(s.person.id, s.studentCurriculum.personId))
        .leftJoinLateral(courseCategories, sql`true`)
        .where(
          and(
            inArray(s.certificate.locationId, locationIds),
            issuedAndVisible(),
            issuedAfter === undefined
              ? undefined
              : gte(s.certificate.issuedAt, issuedAfter),
            issuedBefore === undefined
              ? undefined
              : lt(s.certificate.issuedAt, issuedBefore),
            after === undefined
              ? undefined
              : and(
                  // The plain bound lets the index on (location_id,
                  // issued_at) start at the key; the second part breaks
                  // ties on the same microsecond by id.
                  gte(s.certificate.issuedAt, after.issuedAt),
                  or(
                    gt(s.certificate.issuedAt, after.issuedAt),
                    gt(s.certificate.id, after.id),
                  ),
                ),
          ),
        )
        .orderBy(asc(s.certificate.issuedAt), asc(s.certificate.id))
        .limit(limit + 1);

      const items = rows.slice(0, limit).map(toIssuedCertificate);
      const last = items.at(-1);
      return {
        items,
        nextAfter:
          rows.length > limit && last
            ? { issuedAt: last.issuedAt, id: last.id }
            : null,
      };
    },
  ),
);
