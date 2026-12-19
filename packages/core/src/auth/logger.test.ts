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
    redactingLogger.log?.("error", "Missing or null Origin");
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
    ["[Better Auth] Missing or null Origin"],
  ]);
});

test("Better Auth's lines that carry request data are logged without it", () => {
  const address = "zeiler@example.com";
  const referer = `https://evil.example/login/code?email=${address}`;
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
    redactingLogger.log?.("error", `Invalid origin: ${referer}`);
    redactingLogger.log?.(
      "info",
      `If it's a valid URL, please add ${referer} to trustedOrigins in your auth config\n`,
      "Current list of trustedOrigins: http://localhost:3000",
    );
    redactingLogger.log?.("error", `Invalid callbackURL: /x?email=${address}`);
    redactingLogger.log?.("debug", "No JWKS key found for kid: abc.def");
    redactingLogger.log?.("error", `Introspection failed: token of ${address}`);
    // A line of a shape not listed: addresses and URLs are withheld anyway.
    redactingLogger.log?.(
      "warn",
      `Something new about ${address} at ${referer}`,
    );
  } finally {
    for (const spy of spies) spy.mock.restore();
  }

  assert.deepStrictEqual(lines, [
    ["[Better Auth] Invalid origin (value withheld)"],
    [
      "[Better Auth] If it's a valid URL, please add it to trustedOrigins (value withheld)",
      { args: ["string"] },
    ],
    ["[Better Auth] Invalid callbackURL (value withheld)"],
    ["[Better Auth] No JWKS key found for kid (value withheld)"],
    ["[Better Auth] Introspection failed (message withheld)"],
    ["[Better Auth] Something new about [withheld] at [withheld]"],
  ]);
});
