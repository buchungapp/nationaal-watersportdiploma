import assert from "node:assert/strict";
import { test } from "node:test";

import { Schema, SchemaAST } from "effect";

import {
  API_ERRORS,
  ERROR_PRECEDENCE,
  ERROR_STATUS,
  errorDocUrl,
  ValidationFailed,
} from "./errors.ts";

const expected = [
  ["ValidationFailed", "validation_failed", 400],
  ["Unauthorized", "unauthorized", 401],
  ["ConnectionInactive", "connection_inactive", 403],
  ["Forbidden", "forbidden", 403],
  ["NotFound", "not_found", 404],
  ["RateLimited", "rate_limited", 429],
  ["InternalError", "internal_error", 500],
  ["ServiceUnavailable", "service_unavailable", 503],
] as const;

test("every error class produces the envelope with its documented status", () => {
  assert.equal(API_ERRORS.length, expected.length);
  for (const [index, [name, code, status]] of expected.entries()) {
    const ErrorClass = API_ERRORS[index];
    assert.ok(ErrorClass, name);
    assert.equal(ErrorClass.name, name);
    assert.equal(
      SchemaAST.resolve(ErrorClass.ast)?.httpApiStatus,
      status,
      name,
    );
    assert.equal(ERROR_STATUS[code], status, name);
    const body = {
      error: {
        code,
        message: "Something is wrong.",
        docUrl: `https://developers.nationaalwatersportdiploma.nl/docs/api/errors#${code}`,
        requestId: "req_123",
      },
    };
    const error: unknown = Schema.decodeUnknownSync(ErrorClass as never)(body);
    assert.ok(error instanceof ErrorClass, name);
    assert.deepEqual(
      Schema.encodeUnknownSync(ErrorClass as never)(error),
      body,
      name,
    );
    // The code is fixed per class.
    assert.throws(
      () =>
        Schema.decodeUnknownSync(ErrorClass as never)({
          error: { ...body.error, code: "other" },
        }),
      name,
    );
    // The documentation address is not part of the contract: a client built
    // against this schema keeps working when the documentation moves.
    const moved: unknown = Schema.decodeUnknownSync(ErrorClass as never)({
      error: {
        ...body.error,
        docUrl: `https://elsewhere.example/errors#${code}`,
      },
    });
    assert.ok(moved instanceof ErrorClass, name);
  }
});

test("details are bounded and carry a path and a message", () => {
  const error = new ValidationFailed({
    error: {
      code: "validation_failed",
      message: "The query is invalid.",
      docUrl: errorDocUrl("validation_failed"),
      requestId: "req_123",
      details: [{ path: "query.limit", message: "Expected at most 100" }],
    },
  });
  const encode = Schema.encodeUnknownSync(ValidationFailed);
  assert.deepEqual(encode(error), {
    error: {
      code: "validation_failed",
      message: "The query is invalid.",
      docUrl:
        "https://developers.nationaalwatersportdiploma.nl/docs/api/errors#validation_failed",
      requestId: "req_123",
      details: [{ path: "query.limit", message: "Expected at most 100" }],
    },
  });
  const detail = { path: "query.limit", message: "x" };
  const decode = Schema.decodeUnknownSync(ValidationFailed);
  const withDetails = (details: unknown) => ({
    error: { ...encode(error).error, details },
  });
  assert.ok(decode(withDetails(Array.from({ length: 20 }, () => detail))));
  assert.throws(() =>
    decode(withDetails(Array.from({ length: 21 }, () => detail))),
  );
  assert.throws(() =>
    decode(withDetails([{ path: "query.limit", message: "x".repeat(201) }])),
  );
});

test("the precedence list follows section 7", () => {
  assert.deepEqual(
    ERROR_PRECEDENCE.map((step) => step.code),
    [
      "not_found",
      "not_found",
      "unauthorized",
      "rate_limited",
      "validation_failed",
      "connection_inactive",
      "rate_limited",
      "forbidden",
      "validation_failed",
      "validation_failed",
    ],
  );
});
