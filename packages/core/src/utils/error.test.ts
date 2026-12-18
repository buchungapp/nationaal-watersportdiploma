import assert from "node:assert";
import test from "node:test";
import { DrizzleQueryError } from "drizzle-orm";
import { CoreError, errorLogFields } from "./error.ts";

const SECRET = "secret-bind-value-0123456789";

function databaseError() {
  const cause = Object.assign(new Error(`duplicate key: ${SECRET}`), {
    code: "23505",
    severity: "ERROR",
  });
  return new DrizzleQueryError(
    'insert into "session" ("token") values ($1)',
    [SECRET],
    cause,
  );
}

test("errorLogFields gives the class and code of a database error, never its message", () => {
  const error = databaseError();
  assert.ok(error.message.includes(SECRET), "the message carries the value");

  const fields = errorLogFields(error);
  assert.deepStrictEqual(fields, {
    error: "DrizzleQueryError",
    code: "23505",
  });
  assert.ok(!JSON.stringify(fields).includes(SECRET));
});

test("errorLogFields gives a CoreError's type and operation, never its message", () => {
  const error = CoreError.fromUnknown(databaseError());
  error.failingQuery = "api.app.rotateSecret";
  assert.ok(error.message.includes(SECRET), "the message carries the value");

  const fields = errorLogFields(error);
  assert.deepStrictEqual(fields, {
    error: "CoreError",
    type: "UniqueKey",
    operation: "api.app.rotateSecret",
    code: "23505",
  });
  assert.ok(!JSON.stringify(fields).includes(SECRET));
});

test("errorLogFields gives an APIError's status and anything else its class", () => {
  const apiError = Object.assign(new Error(SECRET), {
    name: "APIError",
    status: "BAD_REQUEST",
  });
  assert.deepStrictEqual(errorLogFields(apiError), {
    error: "APIError",
    status: "BAD_REQUEST",
  });
  assert.deepStrictEqual(errorLogFields(new TypeError(SECRET)), {
    error: "TypeError",
  });
  assert.deepStrictEqual(errorLogFields(SECRET), { error: "string" });
  assert.deepStrictEqual(errorLogFields(undefined), { error: "undefined" });
});
