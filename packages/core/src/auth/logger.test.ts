import assert from "node:assert";
import test, { mock } from "node:test";
import { DrizzleQueryError } from "drizzle-orm";
import { redactingLogger } from "./logger.ts";

test("Better Auth's logger never writes a database error's message or values", () => {
  const secret = "client-secret-value-0123456789";
  const failed = new DrizzleQueryError(
    'update "better_auth"."oauth_client" set "client_secret" = $1',
    [secret],
    Object.assign(new Error(`violates check: ${secret}`), { code: "23514" }),
  );
  const lines: unknown[][] = [];
  const record = (...args: unknown[]) => {
    lines.push(args);
  };
  const spies = [
    mock.method(console, "error", record),
    mock.method(console, "warn", record),
    mock.method(console, "info", record),
  ];
  try {
    // The router used to log a failed query's message as the line itself.
    redactingLogger.log?.("error", failed.message);
    redactingLogger.log?.("error", "Failed to update the client", failed);
    redactingLogger.log?.("warn", failed as unknown as string);
    redactingLogger.log?.("error", "Invalid redirect URL: https://x.example");
  } finally {
    for (const spy of spies) spy.mock.restore();
  }

  const written = JSON.stringify(lines);
  assert.ok(!written.includes(secret), written);
  assert.ok(!written.includes("client_secret"), written);
  assert.deepStrictEqual(lines, [
    ["[Better Auth] database error (message withheld)"],
    [
      "[Better Auth] Failed to update the client",
      { args: [{ error: "DrizzleQueryError", code: "23514" }] },
    ],
    ['[Better Auth] {"error":"DrizzleQueryError","code":"23514"}'],
    ["[Better Auth] Invalid redirect URL: https://x.example"],
  ]);
});
