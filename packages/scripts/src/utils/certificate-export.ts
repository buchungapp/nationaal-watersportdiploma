import { link, lstat, mkdir, open, realpath, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CertificateWithHolder } from "@nawadi/api-contract";
import { Certificate, useTransaction } from "@nawadi/core";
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
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Exit, Schema, SchemaIssue } from "effect";
import { z } from "zod";

const date = z.string().date();
const dateTime = z.string().datetime({ offset: true });

/**
 * Certificates read per query. Certificate.listIssued's largest page: a
 * large school's season is one or two queries, and one page stays small in
 * memory. Every page is read in the same snapshot.
 */
export const EXPORT_PAGE_SIZE = Certificate.LIST_ISSUED_MAX_LIMIT;

export class CertificateExportError extends Error {}

function utcTimestamp(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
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

/**
 * Writes the export as a new file at `output`, never over an existing one.
 * A private temporary file is written first and then linked into place, so
 * the final path never holds a partial export. A temporary file that cannot
 * be removed does not skip the check on where the export landed; the error
 * then says the export was written and names the file to delete.
 */
export async function writeExportFile(
  output: string,
  content: string,
  {
    createDirectory,
    root = repositoryRoot,
  }: { createDirectory: boolean; root?: string },
) {
  try {
    if (createDirectory) {
      await mkdir(path.dirname(output), { recursive: true, mode: 0o700 });
    }

    const checkedOutput = await guardOutputPath(output, root);
    const temporary = `${checkedOutput}.${process.pid}.tmp`;
    let leftover = false;
    const file = await open(temporary, "wx", 0o600);
    try {
      try {
        await file.writeFile(content, "utf8");
      } finally {
        await file.close();
      }
      // Fails if the path exists.
      await link(temporary, checkedOutput);
    } finally {
      await unlink(temporary).catch(() => {
        leftover = true;
      });
    }
    try {
      await assertWrittenOutsideRepository(checkedOutput, root);
    } catch (error) {
      await unlink(checkedOutput);
      throw error;
    }
    if (leftover) {
      throw new CertificateExportError(
        `The export was written to ${JSON.stringify(checkedOutput)}, but the temporary file ${JSON.stringify(temporary)} could not be removed; delete it.`,
      );
    }
  } catch (error) {
    if (error instanceof CertificateExportError) throw error;
    if (hasErrorCode(error, "EEXIST")) {
      throw new CertificateExportError(
        "Refusing to overwrite an existing output file.",
      );
    }
    throw new CertificateExportError("Could not write the export file.");
  }
}

const decodeCertificate = Schema.decodeUnknownExit(CertificateWithHolder, {
  onExcessProperty: "error",
});
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

/**
 * Validates one item against the contract's full variant, the one definition
 * of the certificate resource. The error names the certificate id and the
 * field path only: issue messages can repeat private values.
 */
export function validateCertificate(item: Certificate.IssuedCertificate) {
  const result = decodeCertificate(item);
  if (Exit.isSuccess(result)) return result.value;
  const id = Schema.is(CertificateWithHolder.fields.id)(item.id)
    ? item.id
    : "(invalid UUID)";
  const issue = Exit.findErrorOption(result);
  const first =
    issue._tag === "Some"
      ? formatIssues(issue.value.issue).issues[0]
      : undefined;
  const field =
    first?.path
      ?.map((segment) =>
        String(typeof segment === "object" ? segment.key : segment),
      )
      .join(".") || "(resource)";
  throw new CertificateExportError(
    `Certificate ${id} failed validation at ${field}.`,
  );
}

/**
 * Reads the export inside the caller's transaction: validates the location
 * handles, counts the certificates the visibility rule leaves out, reads
 * every page of Certificate.listIssued, and finds courses with more than one
 * age category. Run it in one read-only repeatable-read transaction, started
 * with core's withTransaction so listIssued reads the same snapshot.
 */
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
  if (useTransaction() !== tx) {
    throw new CertificateExportError(
      "The export must run inside core's transaction context.",
    );
  }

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
  const [firstLocationId, ...otherLocationIds] = requestedLocations.map(
    ({ id }) => id,
  );
  if (firstLocationId === undefined) {
    throw new CertificateExportError("At least one location is required.");
  }
  const locationIds: [string, ...string[]] = [
    firstLocationId,
    ...otherLocationIds,
  ];

  const now = sql`now()`;
  const exclusions = await tx
    .select({ locationId: s.certificate.locationId, count: count() })
    .from(s.certificate)
    .where(
      and(
        inArray(s.certificate.locationId, locationIds),
        isNull(s.certificate.deletedAt),
        isNotNull(s.certificate.issuedAt),
        gte(s.certificate.issuedAt, issuedAfter),
        lt(s.certificate.issuedAt, issuedBefore),
        or(
          isNull(s.certificate.visibleFrom),
          gt(s.certificate.visibleFrom, now),
        ),
      ),
    )
    .groupBy(s.certificate.locationId);

  const items = [];
  let after: Certificate.IssuedCertificateKey | undefined;
  do {
    const page = await Certificate.listIssued({
      locationIds,
      issuedAfter,
      issuedBefore,
      after,
      limit: EXPORT_PAGE_SIZE,
    });
    items.push(...page.items.map(validateCertificate));
    after = page.nextAfter ?? undefined;
  } while (after);

  const coursesWithMultipleAgeCategories =
    await queryCoursesWithMultipleAgeCategories(tx, [
      ...new Set(items.map(({ course }) => course.handle)),
    ]);

  return {
    items,
    locations: requestedLocations,
    exclusions,
    coursesWithMultipleAgeCategories,
  };
}

/**
 * The given courses that have more than one age category (a child of
 * `leeftijdscategorie`). A course is meant to have one, so more is a data
 * error; the resource lists them all and the export warns about the course.
 */
async function queryCoursesWithMultipleAgeCategories(
  tx: Transaction,
  courseHandles: string[],
) {
  if (!courseHandles.length) return [];
  const parentCategory = alias(s.category, "parent_category");
  const rows = await tx
    .select({ handle: s.course.handle })
    .from(s.course)
    .innerJoin(s.courseCategory, eq(s.courseCategory.courseId, s.course.id))
    .innerJoin(s.category, eq(s.category.id, s.courseCategory.categoryId))
    .innerJoin(
      parentCategory,
      eq(parentCategory.id, s.category.parentCategoryId),
    )
    .where(
      and(
        inArray(s.course.handle, courseHandles),
        eq(parentCategory.handle, "leeftijdscategorie"),
      ),
    )
    .groupBy(s.course.handle)
    .having(sql`count(*) > 1`)
    .orderBy(asc(s.course.handle));
  return rows.map(({ handle }) => handle);
}
