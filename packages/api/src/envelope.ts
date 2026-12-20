import {
  API_ERRORS,
  type ApiError,
  ConnectionInactive,
  ERROR_DETAIL_MESSAGE_MAX,
  ERROR_DETAILS_MAX,
  ERROR_STATUS,
  type ErrorCode,
  errorDocUrl,
  Forbidden,
  InternalError,
  NotFound,
  RateLimited,
  ServiceUnavailable,
  Unauthorized,
  ValidationFailed,
} from "@nawadi/api-contract";
import { SchemaIssue } from "effect";

import { standardHeaders } from "./mount.ts";

export interface Detail {
  readonly path: string;
  readonly message: string;
}

/** A refusal before or inside HttpApi, before it becomes a response. */
export interface Failure {
  readonly code: ErrorCode;
  readonly message?: string;
  readonly details?: ReadonlyArray<Detail>;
  /** Extra response headers, such as `Retry-After`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** Thrown inside the transport to answer with an envelope. */
export class TransportFailure extends Error {
  constructor(readonly failure: Failure) {
    super(failure.code);
    this.name = "TransportFailure";
  }
}

const MESSAGES: Record<ErrorCode, string> = {
  validation_failed: "The request is malformed; details lists the problems.",
  unauthorized:
    "A valid access token from the client credentials grant is required.",
  connection_inactive:
    "The connection named in NWD-Connection is unknown, belongs to another app, or was disconnected.",
  forbidden: "The connection lacks the scope this operation requires.",
  not_found: "There is no such operation.",
  rate_limited:
    "Too many requests. Retry after the number of seconds in Retry-After.",
  internal_error:
    "An unexpected error occurred. Quote the requestId when reporting it.",
  service_unavailable:
    "A service the API depends on is unavailable. Retry later.",
};

/**
 * Cuts details to what the contract allows: at most 20, each message at most
 * 200 characters. Without this, encoding a long list would fail.
 */
export function boundDetails(
  details: ReadonlyArray<Detail>,
): ReadonlyArray<Detail> {
  return details.slice(0, ERROR_DETAILS_MAX).map(({ path, message }) => ({
    path,
    message: message.slice(0, ERROR_DETAIL_MESSAGE_MAX),
  }));
}

/** The fields of an envelope: what goes under `error`. */
export function errorFields(failure: Failure, requestId: string) {
  return {
    code: failure.code,
    message: failure.message ?? MESSAGES[failure.code],
    docUrl: errorDocUrl(failure.code),
    requestId,
    ...(failure.details && failure.details.length > 0
      ? { details: boundDetails(failure.details) }
      : {}),
  };
}

/** The response for a failure, with the standard headers. */
export function errorResponse(failure: Failure, requestId: string): Response {
  const headers = standardHeaders(requestId);
  headers.set("Content-Type", "application/json");
  if (failure.code === "unauthorized")
    headers.set("WWW-Authenticate", "Bearer");
  for (const [name, value] of Object.entries(failure.headers ?? {}))
    headers.set(name, value);
  return new Response(
    JSON.stringify({ error: errorFields(failure, requestId) }),
    { status: ERROR_STATUS[failure.code], headers },
  );
}

/**
 * Schema issues as details, prefixed with the request part: `query.limit`.
 * The issue messages may quote the caller's own input back; that is bounded
 * and never logged.
 */
export function schemaDetails(
  part: "query" | "header" | "path",
  issue: SchemaIssue.Issue,
): ReadonlyArray<Detail> {
  return boundDetails(
    SchemaIssue.makeFormatterStandardSchemaV1()(issue).issues.map((entry) => ({
      path: [
        part,
        ...(entry.path ?? []).map((key) =>
          String(typeof key === "object" ? key.key : key),
        ),
      ].join("."),
      message: entry.message,
    })),
  );
}

const ERROR_CLASSES = {
  validation_failed: ValidationFailed,
  unauthorized: Unauthorized,
  connection_inactive: ConnectionInactive,
  forbidden: Forbidden,
  not_found: NotFound,
  rate_limited: RateLimited,
  internal_error: InternalError,
  service_unavailable: ServiceUnavailable,
} as const satisfies Record<ErrorCode, (typeof API_ERRORS)[number]>;

/** A contract error instance for a failure, for handlers and middleware to fail with. */
export function apiError<Code extends ErrorCode>(
  failure: Failure & { readonly code: Code },
  requestId: string,
): InstanceType<(typeof ERROR_CLASSES)[Code]> {
  const ErrorClass = ERROR_CLASSES[failure.code] as unknown as new (fields: {
    readonly error: unknown;
  }) => InstanceType<(typeof ERROR_CLASSES)[Code]>;
  return new ErrorClass({ error: errorFields(failure, requestId) });
}

/** A contract error instance, as a handler or middleware fails with it. */
export function isApiError(value: unknown): value is ApiError {
  return API_ERRORS.some((ErrorClass) => value instanceof ErrorClass);
}

/** A contract error back into a failure. Its request id is the transport's. */
export function failureOfApiError(error: ApiError): Failure {
  const { code, message, details } = error.error;
  return { code, message, ...(details ? { details } : {}) };
}

/**
 * What the log may say about an unexpected error: the class names along the
 * cause chain and the stack frames, never a message. A message can carry data
 * (a database error quotes the values of a failed row).
 */
export function describeFailure(error: unknown): {
  readonly error_class: string;
  readonly error_causes?: string;
  readonly stack?: string;
} {
  const classes: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== undefined; depth++) {
    classes.push(
      current instanceof Error
        ? current.constructor.name || current.name
        : typeof current,
    );
    current = current instanceof Error ? current.cause : undefined;
  }
  // The stack opens with the name and the message, which can span lines that
  // look like frames; the frames start after it.
  const stack =
    error instanceof Error && typeof error.stack === "string"
      ? error.stack
          .split("\n")
          .slice(error.message.split("\n").length)
          .filter((line) => /^\s+at /.test(line))
          .join("\n")
      : undefined;
  return {
    error_class: classes[0] ?? "unknown",
    ...(classes.length > 1
      ? { error_causes: classes.slice(1).join(" < ") }
      : {}),
    ...(stack ? { stack } : {}),
  };
}
