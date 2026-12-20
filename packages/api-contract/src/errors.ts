import { Schema } from "effect";

import {
  ERROR_DETAIL_MESSAGE_MAX,
  ERROR_DETAILS_MAX,
  ERRORS_DOC_URL,
} from "./constants.ts";

/** One problem with the request, such as a bad query parameter. */
export const ErrorDetail = Schema.Struct({
  path: Schema.String.annotate({
    description:
      "Where the problem is, prefixed with the request part: query.limit, path.id, header.nwd-connection.",
  }),
  message: Schema.String.check(Schema.isMaxLength(ERROR_DETAIL_MESSAGE_MAX)),
}).annotate({
  identifier: "ErrorDetail",
  description: "One problem with the request.",
});

const ErrorDetails = Schema.Array(ErrorDetail).check(
  Schema.isMaxLength(ERROR_DETAILS_MAX),
);

/** The documentation address of an error code. */
export const errorDocUrl = <Code extends string>(code: Code) =>
  `${ERRORS_DOC_URL}#${code}` as const;

const envelope = <Code extends string>(code: Code) => ({
  error: Schema.Struct({
    code: Schema.Literal(code),
    message: Schema.String.annotate({
      description: "For the developer; may change at any time. Act on code.",
    }),
    // A string, not a fixed value: the address may move without that being
    // a breaking change. Stripe (`doc_url`) and GitHub (`documentation_url`)
    // type theirs the same way.
    docUrl: Schema.String.annotate({
      description:
        "The documentation of this code. For reading; the address may change.",
      examples: [errorDocUrl(code)],
    }),
    requestId: Schema.String.annotate({
      description:
        "The X-Request-Id of the response; quote it when asking for help.",
    }),
    details: Schema.optionalKey(ErrorDetails),
  }),
});

/** 400: bad query, bad or mismatched cursor, missing or malformed NWD-Connection. */
export class ValidationFailed extends Schema.Error<ValidationFailed>(
  "ValidationFailed",
)(envelope("validation_failed"), {
  httpApiStatus: 400,
  description:
    "The request is malformed: a malformed path ID, a bad query parameter, a bad cursor or one used with other filters, or a missing or malformed NWD-Connection header. details lists the problems.",
}) {}

/** 401: no token, a bad token, a user's token, or a suspended or deleted app. */
export class Unauthorized extends Schema.Error<Unauthorized>("Unauthorized")(
  envelope("unauthorized"),
  {
    httpApiStatus: 401,
    description:
      "No token, an invalid or expired token, a token not issued with client credentials, or a suspended or removed app. The response carries WWW-Authenticate: Bearer.",
  },
) {}

export const connectionInactiveDescription =
  "The connection named in NWD-Connection is unknown, belongs to another app, or was disconnected.";

/**
 * 403: the connection is unknown, belongs to another app, or was
 * disconnected. One code for all three, so an app cannot probe for ids.
 */
export class ConnectionInactive extends Schema.Error<ConnectionInactive>(
  "ConnectionInactive",
)(envelope("connection_inactive"), {
  httpApiStatus: 403,
  description: connectionInactiveDescription,
}) {}

/** 403: the connection lacks the scope the endpoint needs. */
export class Forbidden extends Schema.Error<Forbidden>("Forbidden")(
  envelope("forbidden"),
  {
    httpApiStatus: 403,
    description: "The connection lacks the scope this operation requires.",
  },
) {}

/** 404: unknown route, missing or unpublished resource, wrong host or disabled API. */
export class NotFound extends Schema.Error<NotFound>("NotFound")(
  envelope("not_found"),
  {
    httpApiStatus: 404,
    description: "The operation or requested resource was not found.",
  },
) {}

/** 429: a rate limit was reached. */
export class RateLimited extends Schema.Error<RateLimited>("RateLimited")(
  envelope("rate_limited"),
  {
    httpApiStatus: 429,
    description:
      "Too many requests for this app or connection. Retry after the number of seconds in Retry-After.",
  },
) {}

/** 500: anything unmapped. */
export class InternalError extends Schema.Error<InternalError>("InternalError")(
  envelope("internal_error"),
  {
    httpApiStatus: 500,
    description: "An unexpected error. Quote requestId when reporting it.",
  },
) {}

/** 503: a dependency is down. */
export class ServiceUnavailable extends Schema.Error<ServiceUnavailable>(
  "ServiceUnavailable",
)(envelope("service_unavailable"), {
  httpApiStatus: 503,
  description: "A service the API depends on is unavailable. Retry later.",
}) {}

/** Every error class of the API, in the order of the error table. */
export const API_ERRORS = [
  ValidationFailed,
  Unauthorized,
  ConnectionInactive,
  Forbidden,
  NotFound,
  RateLimited,
  InternalError,
  ServiceUnavailable,
] as const;

export type ApiError = InstanceType<(typeof API_ERRORS)[number]>;
export type ErrorCode = ApiError["error"]["code"];

/** The HTTP status of each error code. */
export const ERROR_STATUS = {
  validation_failed: 400,
  unauthorized: 401,
  connection_inactive: 403,
  forbidden: 403,
  not_found: 404,
  rate_limited: 429,
  internal_error: 500,
  service_unavailable: 503,
} as const satisfies Record<ErrorCode, number>;

/**
 * When several errors apply, the first check in this order decides the
 * response. The transport and the gate run their checks in this order.
 */
export const ERROR_PRECEDENCE = [
  { check: "API switched off or wrong host", code: "not_found" },
  { check: "unknown route", code: "not_found" },
  { check: "token", code: "unauthorized" },
  { check: "per-app rate limit", code: "rate_limited" },
  { check: "connection header", code: "validation_failed" },
  { check: "connection", code: "connection_inactive" },
  { check: "per-connection rate limit", code: "rate_limited" },
  { check: "scope", code: "forbidden" },
  { check: "path", code: "validation_failed" },
  { check: "query", code: "validation_failed" },
] as const satisfies ReadonlyArray<{
  readonly check: string;
  readonly code: ErrorCode;
}>;
