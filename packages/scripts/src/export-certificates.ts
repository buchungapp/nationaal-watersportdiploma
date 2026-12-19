#!/usr/bin/env tsx
import { withDatabase, withTransaction } from "@nawadi/core";
import "dotenv/config";
import {
  CertificateExportError,
  defaultExportPath,
  guardOutputPath,
  parseExportOptions,
  queryCertificateExport,
  writeExportFile,
} from "./utils/certificate-export.ts";

const usage = `Usage:
  pnpm --filter @nawadi/scripts certificates:export -- --location <handle> [--location <handle> ...] --issued-after <date> [--issued-before <date>] [--out <path>]

  --location       Non-deleted location handle. Repeat or separate handles with commas.
  --issued-after   Inclusive start of the issue window.
  --issued-before  Exclusive end of the issue window. Defaults to now.
  --out            New JSON file outside the git working tree.
                   Defaults to ~/nwd-exports/certificates-<UTC timestamp>.json.
  --help           Show this help.

Dates use YYYY-MM-DD (midnight UTC) or an ISO date-time with a UTC offset.
Set PGURI to the database connection string.`;

function errorCode(error: unknown) {
  return error instanceof Error &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

function errorCause(error: unknown) {
  return error instanceof Error ? error.cause : undefined;
}

async function main() {
  const options = parseExportOptions(process.argv.slice(2));
  if (options.help) {
    console.log(usage);
    return;
  }

  const pgUri = process.env.PGURI;
  if (!pgUri)
    throw new CertificateExportError("PGURI environment variable is required.");
  const output = await guardOutputPath(
    options.out ?? defaultExportPath(options.now),
  );

  // The shared connection factory can enable logging from the environment.
  process.env.DRIZZLE_LOG = "false";
  // One read-only snapshot for every query, Certificate.listIssued included:
  // withTransaction makes the transaction the one useQuery() returns.
  const result = await withDatabase({ connectionString: pgUri }, () =>
    withTransaction((tx) => queryCertificateExport(tx, options), {
      accessMode: "read only",
      isolationLevel: "repeatable read",
    }),
  ).catch((error: unknown) => {
    if (error instanceof CertificateExportError) throw error;
    // The code (for example ECONNREFUSED or a SQLSTATE) names the cause
    // without repeating query values. Core wraps driver errors.
    const code = errorCode(error) ?? errorCode(errorCause(error));
    const suffix = code ? ` (${code})` : "";
    throw new CertificateExportError(
      `Could not read certificates from the database${suffix}.`,
    );
  });

  const { items } = result;
  const content = `${JSON.stringify({ items, nextCursor: null }, null, 2)}\n`;
  await writeExportFile(output, content, {
    createDirectory: options.out === undefined,
  });

  const exported = new Map<string, number>();
  const excluded = new Map(
    result.exclusions.map(({ locationId, count }) => [locationId, count]),
  );
  const locationIds = new Map(
    result.locations.map(({ handle, id }) => [handle, id]),
  );
  for (const { location } of items) {
    exported.set(location.handle, (exported.get(location.handle) ?? 0) + 1);
  }

  console.log(`Output: ${JSON.stringify(output)}`);
  console.log(
    `Issue window: [${options.issuedAfter}, ${options.issuedBefore})`,
  );
  for (const handle of options.locations) {
    const locationId = locationIds.get(handle) ?? "";
    console.log(
      `${JSON.stringify(handle)}: ${exported.get(handle) ?? 0} exported, ${excluded.get(locationId) ?? 0} excluded by visibility`,
    );
  }

  const multiple = result.coursesWithMultipleAgeCategories;
  if (multiple.length) {
    console.warn(
      `Warning: ${multiple.length} course handles have more than one age category, where a course should have one: ${multiple.map((handle) => JSON.stringify(handle)).join(", ")}`,
    );
  }
}

main().catch((error: unknown) => {
  // Driver errors and Zod diagnostics may contain sensitive values.
  console.error(
    error instanceof CertificateExportError
      ? error.message
      : "Certificate export failed.",
  );
  process.exitCode = 1;
});
