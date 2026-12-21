import { Effect, Schema, SchemaGetter } from "effect";

import {
  CURSOR_MAX_LENGTH,
  CURSOR_VERSION,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  PAGE_LIMIT_MIN,
} from "./constants.ts";
import { Scope } from "./scopes.ts";

// ---------------------------------------------------------------------------
// Scalars

export const Uuid = Schema.String.check(Schema.isUUID()).annotate({
  identifier: "Uuid",
  description: "A UUID in its canonical text form.",
});

const NonEmptyString = Schema.String.check(Schema.isNonEmpty());

/**
 * An instant as the API writes it: UTC, with exactly six fractional digits,
 * because Postgres keeps microseconds and a cursor must not lose them.
 */
export const Timestamp = Schema.String.check(
  // A real date and time, not February 31 or 24:00: already in the
  // normalized form, so normalizing changes nothing. Before the pattern,
  // which carries the annotations below into the OpenAPI document.
  Schema.makeFilter(
    (input: string) =>
      normalizeInstant(input) === input || "Expected an existing date and time",
  ),
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u),
).annotate({
  identifier: "Timestamp",
  description:
    "ISO 8601 date-time in UTC with six fractional digits, for example 2026-05-01T09:30:00.123456Z.",
  format: "date-time",
});

/** A calendar date, `YYYY-MM-DD`. */
export const CalendarDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
).annotate({
  identifier: "CalendarDate",
  description: "A calendar date, YYYY-MM-DD.",
  format: "date",
});

const instantPattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Normalizes an ISO 8601 date-time with an offset to the {@link Timestamp}
 * form: UTC, six fractional digits. Returns `undefined` for anything else,
 * including impossible dates and times. Microseconds are kept, which a `Date`
 * would round away.
 */
export const normalizeInstant = (input: string): string | undefined => {
  const match = instantPattern.exec(input);
  if (match === null) return undefined;
  const [, y, mo, d, h, mi, s, fraction = "", offset = "Z"] = match;
  const [year, month, day, hour, minute, second] = [y, mo, d, h, mi, s].map(
    Number,
  ) as [number, number, number, number, number, number];
  if (hour > 23 || minute > 59 || second > 59) return undefined;
  // Not `Date.UTC`, which reads the years 0 to 99 as 1900 to 1999.
  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  check.setUTCHours(hour, minute, second);
  const local = check.getTime();
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  )
    return undefined;
  let offsetMinutes = 0;
  if (offset !== "Z") {
    const offsetHours = Number(offset.slice(1, 3));
    const offsetRest = Number(offset.slice(4, 6));
    if (offsetHours > 23 || offsetRest > 59) return undefined;
    offsetMinutes =
      (offset.startsWith("-") ? -1 : 1) * (offsetHours * 60 + offsetRest);
  }
  const utc = new Date(local - offsetMinutes * 60_000);
  const utcYear = utc.getUTCFullYear();
  if (utcYear < 1 || utcYear > 9999) return undefined;
  return `${utc.toISOString().slice(0, 19)}.${fraction.padEnd(6, "0")}Z`;
};

/**
 * A query bound: ISO 8601 date-time with a `Z` or `±HH:MM` offset and up to
 * six fractional digits. Decodes to the {@link Timestamp} form, so two ways
 * of writing the same instant are the same filter.
 */
export const InstantFromString = Schema.String.check(
  Schema.makeFilter(
    (input: string) =>
      normalizeInstant(input) !== undefined ||
      "Expected an ISO 8601 date-time with an offset, such as 2026-05-01T11:30:00+02:00",
  ),
)
  .annotate({
    description:
      "ISO 8601 date-time with an offset (Z or ±HH:MM) and at most six fractional digits, for example 2026-05-01T11:30:00+02:00.",
    format: "date-time",
  })
  .pipe(
    Schema.decodeTo(Timestamp, {
      decode: SchemaGetter.transform(
        (input: string) => normalizeInstant(input) ?? input,
      ),
      encode: SchemaGetter.passthrough(),
    }),
  );

// ---------------------------------------------------------------------------
// Certificate

const HandleAndTitle = (identifier: string, description: string) =>
  Schema.Struct({
    handle: Schema.String,
    title: NonEmptyString.annotate({
      description: "The stored title, or the handle when none is stored.",
    }),
  }).annotate({ identifier, description });

export const LocationSummary = Schema.Struct({
  id: Uuid,
  handle: Schema.String,
  name: NonEmptyString.annotate({
    description: "The stored name, or the handle when none is stored.",
  }),
}).annotate({
  identifier: "LocationSummary",
  description: "The location that issued the certificate.",
});

export const Course = HandleAndTitle(
  "Course",
  "A course in the NWD diploma line.",
);
export const Discipline = HandleAndTitle(
  "Discipline",
  "The discipline of the course.",
);
export const GearType = HandleAndTitle("GearType", "A type of equipment.");
export const CategoryType = HandleAndTitle(
  "CategoryType",
  "The kind of category, for example the age category (handle leeftijdscategorie) or the sailing water.",
);

export const Category = Schema.Struct({
  type: Schema.NullOr(CategoryType).annotate({
    description: "The kind of category; null when the category has no kind.",
  }),
  handle: Schema.String,
  title: NonEmptyString.annotate({
    description: "The stored title, or the handle when none is stored.",
  }),
}).annotate({
  identifier: "Category",
  description:
    "A category the course belongs to, such as the age category Jeugd or the sailing water Zee.",
});

export const Degree = Schema.Struct({
  handle: Schema.String,
  title: NonEmptyString.annotate({
    description: "The stored title, or the handle when none is stored.",
  }),
  rank: Schema.Int.annotate({
    description:
      "Orders the degrees of a course: a higher rank is a higher degree.",
  }),
}).annotate({
  identifier: "Degree",
  description: "The level within the course.",
});

const certificateFields = {
  id: Uuid,
  issuedAt: Timestamp,
  title: NonEmptyString.annotate({
    description: "The course title, a space, and the degree title.",
  }),
  location: LocationSummary,
  course: Course,
  discipline: Discipline,
  gearType: GearType.annotateKey({
    description: "Equipment used for this certificate.",
  }),
  degree: Degree,
  categories: Schema.Array(Category).annotate({
    description:
      "Every category of the course; an empty list when it has none. Grouped by kind, in a fixed order that NWD sets; categories without a kind come last.",
  }),
};

export const HolderWithoutDetails = Schema.Struct({ id: Uuid }).annotate({
  identifier: "HolderWithoutDetails",
  description:
    "Only the holder ID is returned without certificate_holders:read.",
});

export const HolderWithDetails = Schema.Struct({
  id: Uuid,
  firstName: Schema.String,
  lastNamePrefix: Schema.NullOr(NonEmptyString).annotate({
    description: "Such as 'van der'; null when there is none.",
  }),
  lastName: Schema.NullOr(NonEmptyString),
  dateOfBirth: Schema.NullOr(CalendarDate),
}).annotate({
  identifier: "HolderWithDetails",
  description: "The certificate holder, with personal data.",
});

/** Existing export file format, without API curriculum or module references. */
export const ExportCertificate = Schema.Struct({
  ...certificateFields,
  holder: HolderWithDetails,
  number: Schema.String.check(Schema.isBetweenLength(10, 10)).annotate({
    description: "The 10-character certificate number.",
  }),
});

const awardFields = {
  curriculumId: Uuid.annotateKey({
    description: "The published revision used for this diploma.",
  }),
  moduleIds: Schema.Array(Uuid).annotate({
    description: "Modules on this certificate in curriculum display order.",
  }),
};
/** API response when the connection has both certificate scopes. */
export const CertificateWithHolder = Schema.Struct({
  ...ExportCertificate.fields,
  ...awardFields,
}).annotate({
  identifier: "CertificateWithHolder",
  description:
    "An issued certificate, with holder data and number (scope certificate_holders:read).",
});

/**
 * A certificate with only the holder ID and no certificate number,
 * as returned to a connection without `certificate_holders:read`. Those
 * fields are absent, not null.
 */
export const CertificateWithoutHolder = Schema.Struct({
  ...certificateFields,
  ...awardFields,
  holder: HolderWithoutDetails,
}).annotate({
  identifier: "CertificateWithoutHolder",
  description:
    "An issued certificate with only the holder ID and no certificate number (no certificate_holders:read).",
});

/** Either variant. Every item on one page has the same variant. */
export const Certificate = Schema.Union([
  CertificateWithHolder,
  CertificateWithoutHolder,
]).annotate({
  identifier: "Certificate",
  description:
    "An issued certificate. Whether the holder name, date of birth and certificate number are present depends on the connection's scopes.",
});

// ---------------------------------------------------------------------------
// Paging

export const PageLimit = Schema.Int.check(
  Schema.isBetween({ minimum: PAGE_LIMIT_MIN, maximum: PAGE_LIMIT_MAX }),
).annotate({
  identifier: "PageLimit",
  description: `Items per page, ${PAGE_LIMIT_MIN} to ${PAGE_LIMIT_MAX}, default ${PAGE_LIMIT_DEFAULT}.`,
});

const PageLimitFromString = Schema.NumberFromString.pipe(
  Schema.decodeTo(PageLimit),
);

/** What a cursor carries, taken from the last row returned. */
export const CursorPayload = Schema.Struct({
  v: Schema.Literal(CURSOR_VERSION),
  issuedAt: Timestamp,
  id: Uuid,
  f: Schema.String.annotate({
    description: "The hash of the filters the cursor belongs to.",
  }),
});
export type CursorPayload = typeof CursorPayload.Type;

/**
 * The opaque cursor: base64url (no padding) of the JSON of
 * {@link CursorPayload}. Decodes to the payload. It is not signed: changing it
 * only moves the caller inside results its connection may read anyway.
 */
export const Cursor = Schema.String.check(
  Schema.isMaxLength(CURSOR_MAX_LENGTH),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/u),
)
  .annotate({
    identifier: "Cursor",
    description: `Opaque; pass nextCursor from the previous page unchanged, with the same filters. At most ${CURSOR_MAX_LENGTH} characters.`,
  })
  .pipe(
    Schema.decodeTo(
      Schema.StringFromBase64Url.pipe(
        Schema.decodeTo(Schema.fromJsonString(CursorPayload)),
      ),
    ),
  );

/** The filters a cursor is bound to, in decoded (normalized) form. */
export interface CertificateFilters {
  readonly issuedAfter?: string | undefined;
  readonly issuedBefore?: string | undefined;
}

/**
 * The hash of the filters in a canonical form: the normalized bounds in a
 * fixed order, absent ones as empty. FNV-1a 64-bit, hex. Not cryptographic,
 * and it need not be: the cursor is not signed, the hash only catches a
 * cursor reused with other filters by mistake, and a forged match gains
 * nothing.
 */
export const filterHash = (filters: CertificateFilters): string => {
  return hashFilters([filters.issuedAfter ?? "", filters.issuedBefore ?? ""]);
};
function hashFilters(values: string[]) {
  const canonical = JSON.stringify(values);
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(canonical)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}

/** Encodes a cursor payload into the opaque string. */
export const encodeCursor = Schema.encodeSync(Cursor);

/** Decodes an opaque cursor; `undefined` when it is not a valid cursor. */
export const decodeCursor = (cursor: string): CursorPayload | undefined => {
  const result = Schema.decodeUnknownOption(Cursor)(cursor);
  return result._tag === "Some" ? result.value : undefined;
};

/** The query of `GET /v1/certificates`, decoded from the query string. */
export const ListCertificatesQuery = Schema.Struct({
  limit: PageLimitFromString.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(String(PAGE_LIMIT_DEFAULT))),
  ),
  cursor: Schema.optionalKey(Cursor),
  issuedAfter: Schema.optionalKey(
    InstantFromString.annotateKey({
      description:
        "Only certificates issued at or after this instant (inclusive).",
    }),
  ),
  issuedBefore: Schema.optionalKey(
    InstantFromString.annotateKey({
      description: "Only certificates issued before this instant (exclusive).",
    }),
  ),
}).check(
  Schema.makeFilter(
    (query) =>
      query.cursor === undefined ||
      query.cursor.f === filterHash(query) || {
        path: ["cursor"],
        issue: "The cursor belongs to other filters",
      },
  ),
);
export type ListCertificatesQuery = typeof ListCertificatesQuery.Type;

export const CertificatePage = Schema.Struct({
  items: Schema.Array(Certificate),
  nextCursor: Schema.NullOr(Schema.String).annotate({
    description: "Pass as cursor to get the next page; null on the last page.",
  }),
}).annotate({
  identifier: "CertificatePage",
  description:
    "Certificates sorted by issuedAt ascending, then id. Only issued, not withdrawn, already visible certificates of the connection's location.",
});

// ---------------------------------------------------------------------------
// Connection

export const Connection = Schema.Struct({
  id: Uuid,
  location: LocationSummary.annotateKey({
    description: "The location this connection stands for.",
  }),
  scopes: Schema.Array(Scope).annotateKey({
    description:
      "The scopes in effect for this connection: those the school approved that the token and the app also carry.",
  }),
  connectedAt: Timestamp,
}).annotate({
  identifier: "Connection",
  description: "A location's connection to an app.",
});

// ---------------------------------------------------------------------------
// Headers

/** The connection header. HTTP header names arrive in lower case. */
export const ConnectionHeaders = Schema.Struct({
  "nwd-connection": Uuid.annotateKey({
    description: "The connection id the request acts for.",
  }),
});

export const ProgramSummary = Schema.Struct({
  id: Uuid,
  course: Course,
  discipline: Discipline,
  degree: Degree,
  categories: Schema.Array(Category),
  isConsumer: Schema.Boolean.annotate({
    description: "Whether this programme belongs to the consumer diploma line.",
  }),
}).annotate({ identifier: "ProgramSummary" });

export const Curriculum = Schema.Struct({
  id: Uuid,
  revision: Schema.String,
  startedAt: Timestamp,
  program: ProgramSummary,
  gearTypes: Schema.Array(GearType).annotate({
    description: "Equipment suitable for this curriculum.",
  }),
  modules: Schema.Array(
    Schema.Struct({
      id: Uuid,
      title: NonEmptyString,
      classification: Schema.Literals(["core", "elective"]),
      competencies: Schema.Array(
        Schema.Struct({
          id: Uuid,
          title: NonEmptyString,
          type: Schema.Literals(["knowledge", "skill"]),
          requirement: Schema.NullOr(Schema.String),
        }),
      ),
    }),
  ),
}).annotate({ identifier: "Curriculum" });

const ProgramCursorPayload = Schema.Struct({
  v: Schema.Literal(CURSOR_VERSION),
  courseId: Uuid,
  // The database stores degree rank as a PostgreSQL smallint.
  rank: Schema.Int.check(Schema.isBetween({ minimum: -32768, maximum: 32767 })),
  id: Uuid,
  f: Schema.String,
});
const ProgramCursor = Schema.String.check(
  Schema.isMaxLength(CURSOR_MAX_LENGTH),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/u),
).pipe(
  Schema.decodeTo(
    Schema.StringFromBase64Url.pipe(
      Schema.decodeTo(Schema.fromJsonString(ProgramCursorPayload)),
    ),
  ),
);
export const encodeProgramCursor = Schema.encodeSync(ProgramCursor);
export const programFilterHash = (course?: string) =>
  hashFilters(["programs", course ?? ""]);
export const ListProgramsQuery = Schema.Struct({
  limit: ListCertificatesQuery.fields.limit,
  cursor: Schema.optionalKey(ProgramCursor),
  course: Schema.optionalKey(
    NonEmptyString.check(
      // PostgreSQL text cannot represent a NUL character.
      Schema.makeFilter(
        (value: string) =>
          !value.includes("\0") || "A course handle cannot contain NUL",
      ),
    ).annotateKey({
      description:
        "Exact course handle without NUL characters, for example kielboot-jeugd.",
    }),
  ),
}).check(
  Schema.makeFilter(
    (query) =>
      query.cursor === undefined ||
      query.cursor.f === programFilterHash(query.course) || {
        path: ["cursor"],
        issue: "The cursor belongs to other filters",
      },
  ),
);
export const ProgramPage = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({ ...ProgramSummary.fields, curriculumId: Uuid }).annotate({
      identifier: "Program",
    }),
  ),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "ProgramPage" });

// Half the list page limit of 100 leaves room below Vercel's 4.5 MB
// function response limit. The largest of 64 curricula sampled for one
// school was 21 KB, so 50 at that size would be about 1.05 MB. This sample
// is not a catalogue-wide bound.
// https://vercel.com/docs/functions/limitations#response-body-size
const MAX_CURRICULUM_IDS = 50;
const isUuid = Schema.is(Uuid);

export const ListCurriculaQuery = Schema.Struct({
  ids: Schema.String.check(
    Schema.isMaxLength(MAX_CURRICULUM_IDS * 37 - 1),
    Schema.isPattern(
      /^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}(?:,[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})*$/u,
    ),
    Schema.makeFilter((value: string) => {
      const ids = value.split(",");
      return (
        (ids.length <= MAX_CURRICULUM_IDS && ids.every(isUuid)) ||
        `Expected 1 to ${MAX_CURRICULUM_IDS} comma-separated UUIDs`
      );
    }),
  ).annotateKey({
    description: `Required comma-separated list of 1 to ${MAX_CURRICULUM_IDS} curriculum UUIDs. Duplicates count towards the limit.`,
  }),
});

export const CurriculumBatch = Schema.Struct({
  items: Schema.Array(Curriculum),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "CurriculumBatch" });
