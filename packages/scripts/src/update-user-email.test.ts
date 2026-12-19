import assert from "node:assert/strict";
import test from "node:test";
import { describeFailure } from "./update-user-email.ts";

test("a failure is printed without the addresses it carries", () => {
  const address = "zeiler@example.com";
  const unique = Object.assign(
    new Error(`duplicate key value (email)=(${address})`),
    { code: "23505" },
  );
  const wrapped = new Error(`Failed query: params: ${address}`, {
    cause: unique,
  });

  assert.equal(describeFailure(wrapped), "Error (23505)");
  assert.equal(describeFailure(new TypeError(address)), "TypeError");
  assert.equal(describeFailure(address), "string");
});
