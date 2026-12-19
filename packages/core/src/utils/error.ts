import { DatabaseError } from "@nawadi/db";
import { DrizzleQueryError } from "drizzle-orm";
import zod from "zod";

export enum CoreErrorType {
  /**
   * The error that has was not of the expected types! This could be because of a bug
   */
  Unexpected = 0,

  /**
   * The error was of a recognized type, but not categorized
   */
  Other = 1,

  /**
   * A foreign key constraint was violated
   */
  ForeignKey = 2,

  /**
   * A unique key constraint was violated
   */
  UniqueKey = 3,

  /**
   * A not null constraint was violated
   */
  NotNull = 4,

  /**
   * A database check constraint was violated
   */
  Check = 5,

  /**
   * Validation failed
   */
  Validation = 6,

  /**
   * The error is due to a missing value
   */
  MissingValue = 7,
}

/**
 * Whether `err` is a PostgreSQL error. Duck-typed as well, for when the pg
 * module is loaded from different paths and `instanceof` fails.
 */
function isPostgresError(err: unknown): err is DatabaseError {
  if (err instanceof DatabaseError) return true;
  return (
    err instanceof Error &&
    "code" in err &&
    typeof (err as DatabaseError).code === "string" &&
    "severity" in err
  );
}

/**
 * Error class for the core layer. All errors should be of this type. This type could be
 * extended to contain more information about validation or constraint validation.
 */
export class CoreError extends Error {
  /**
   * Set by `wrapQuery` / `wrapCommand` to the operation name so error
   * reporters (e.g. PostHog) can surface which DB call blew up without
   * parsing stack traces. Inner operation wins — an outer wrapper will
   * not overwrite a value set by a deeper wrapper.
   */
  public failingQuery?: string;
  public failingQueryKind?: "query" | "command";

  constructor(
    public readonly type: CoreErrorType,
    options?: ErrorOptions & { cause?: unknown },
  ) {
    const message =
      options?.cause instanceof Error
        ? `${CoreErrorType[type]} / ${options.cause.message}`
        : CoreErrorType[type];

    super(message, { cause: options?.cause });

    this.name = "CoreError";
  }

  public static fromUnknown(error: unknown) {
    if (error instanceof CoreError) {
      return error; // Return the original CoreError to preserve its stack and cause
    }

    if (error instanceof DatabaseError) {
      return CoreError.fromPostgresError(error);
    }

    // Drizzle ORM 0.45+ wraps database errors in DrizzleQueryError
    if (error instanceof DrizzleQueryError) {
      const dbError = CoreError.tryExtractDatabaseError(error.cause);
      if (dbError) {
        return CoreError.fromPostgresError(dbError);
      }
    }

    if (error instanceof zod.ZodError) {
      return CoreError.fromZodError(error);
    }

    if (error instanceof Error) {
      // Check if the error has a cause that is a DatabaseError (e.g., wrapped by Drizzle)
      const dbError = CoreError.tryExtractDatabaseError(error.cause);
      if (dbError) {
        return CoreError.fromPostgresError(dbError);
      }
      return CoreError.fromError(error);
    }

    return new CoreError(CoreErrorType.Unexpected, { cause: error });
  }

  /**
   * Try to extract a DatabaseError from an unknown value.
   * Handles both direct DatabaseError instances and duck-typing for cases
   * where instanceof fails due to module resolution differences.
   */
  private static tryExtractDatabaseError(err: unknown): DatabaseError | null {
    return isPostgresError(err) ? err : null;
  }

  public static fromError(error: Error) {
    return new CoreError(CoreErrorType.Unexpected, { cause: error });
  }

  public static fromPostgresError(error: DatabaseError) {
    // https://www.postgresql.org/docs/current/errcodes-appendix.html
    switch (error.code) {
      case "23000": // integrity_constraint_violation
        return new CoreError(CoreErrorType.Other, { cause: error });
      case "23001": // restrict_violation
        return new CoreError(CoreErrorType.Other, { cause: error });
      case "23502": // not_null_violation
        return new CoreError(CoreErrorType.NotNull, { cause: error });
      case "23503": // foreign_key_violation
        return new CoreError(CoreErrorType.ForeignKey, { cause: error });
      case "23505": // unique_violation
        return new CoreError(CoreErrorType.UniqueKey, { cause: error });
      case "23514": // check_violation
        return new CoreError(CoreErrorType.Check, { cause: error });
      case "23P01": // exclusion_violation
        return new CoreError(CoreErrorType.Other, { cause: error });

      default:
        return new CoreError(CoreErrorType.Unexpected, { cause: error });
    }
  }

  public static fromZodError(error: zod.ZodError) {
    return new CoreError(CoreErrorType.Validation, { cause: error });
  }
}

/** What a log line may say about an error: no message, no values. */
export type ErrorLogFields = {
  /** The error's class, such as `DrizzleQueryError` or `APIError`. */
  error: string;
  /** For a `CoreError`: its type. */
  type?: string;
  /** For Better Auth's `APIError`: its HTTP status name. */
  status?: string;
  /** A PostgreSQL error code (SQLSTATE) found on the error or its causes. */
  code?: string;
  /** For a `CoreError`: the core operation that failed. */
  operation?: string;
};

const SQLSTATE = /^[0-9A-Z]{5}$/;
/** How far down `cause` to look for a database error. */
const MAX_CAUSE_DEPTH = 5;

/**
 * Fields for logging an error without its message. Messages from the
 * database layer can carry SQL bind values (Drizzle's `Failed query: ...
 * params: ...`, repeated in a `CoreError`'s message), and those include
 * session tokens, login codes and OAuth secrets.
 */
export function errorLogFields(error: unknown): ErrorLogFields {
  if (!(error instanceof Error)) return { error: typeof error };

  // Some classes (DrizzleQueryError among them) leave `name` at "Error".
  const fields: ErrorLogFields = {
    error:
      error.name === "Error" && error.constructor.name
        ? error.constructor.name
        : error.name,
  };
  if (error instanceof CoreError) {
    fields.type = CoreErrorType[error.type];
    if (error.failingQuery) fields.operation = error.failingQuery;
  }
  if (error.name === "APIError" && "status" in error) {
    const status = (error as { status: unknown }).status;
    if (typeof status === "string") fields.status = status;
  }

  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && SQLSTATE.test(code)) {
      fields.code = code;
      break;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return fields;
}

/**
 * Whether `error` is a database error or wraps one (through `cause`):
 * Drizzle's query error, a PostgreSQL error, or a `CoreError` that
 * `wrapQuery` / `wrapCommand` made from either. Such a message can carry the
 * failed SQL and its bind values, and a `CoreError` repeats its cause's
 * message.
 */
export function isDatabaseError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current; depth++) {
    if (current instanceof DrizzleQueryError || isPostgresError(current)) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
