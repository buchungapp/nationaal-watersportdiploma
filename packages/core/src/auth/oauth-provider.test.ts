import assert from "node:assert";
import { randomBytes } from "node:crypto";
import test, { mock } from "node:test";
import { DrizzleQueryError } from "drizzle-orm";
import { withTestTransaction } from "../contexts/index.ts";
import * as Api from "../models/api/index.ts";
import { authServerMetadataResponse } from "./metadata.ts";
import { redactingLogger } from "./oauth-provider.ts";
import { createBetterAuthOptions, getBetterAuth } from "./runtime.ts";
import { isImpersonating, isSystemAdmin } from "./staff.ts";

// Test-only values, read when an instance is created.
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString("base64url");
delete process.env.RESEND_API_KEY;

const providerPaths = [
  ["GET", "/oauth2/authorize?response_type=code&client_id=x"],
  ["POST", "/oauth2/token"],
  ["POST", "/oauth2/consent"],
  ["POST", "/oauth2/continue"],
  ["GET", "/jwks"],
  ["GET", "/.well-known/oauth-authorization-server"],
] as const;

function request(method: string, path: string) {
  return getBetterAuth().handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method,
      headers: { "x-forwarded-for": "10.0.0.1" },
    }),
  );
}

test("with OAUTH_PROVIDER_ENABLED unset, Better Auth is the login-only instance", () =>
  withTestTransaction(async () => {
    delete process.env.OAUTH_PROVIDER_ENABLED;
    const options = createBetterAuthOptions();
    assert.deepStrictEqual(
      options.plugins.map((plugin) => plugin.id),
      ["email-otp", "otp-cooldown"],
    );
    assert.strictEqual("disabledPaths" in options, false);
    assert.strictEqual("logger" in options, false);

    const auth = getBetterAuth();
    assert.strictEqual("oauth2Continue" in auth.api, false);
    assert.strictEqual("adminCreateOAuthClient" in auth.api, false);
    for (const [method, path] of providerPaths) {
      const response = await request(method, path);
      assert.strictEqual(response.status, 404, `${method} ${path}`);
    }
    const metadata = await authServerMetadataResponse(
      new Request(
        "http://localhost:3000/.well-known/oauth-authorization-server/api/auth",
      ),
    );
    assert.strictEqual(metadata.status, 404);
    // The login endpoints are untouched.
    const ok = await request("GET", "/ok");
    assert.strictEqual(ok.status, 200);

    await assert.rejects(
      Api.App.create({
        headers: new Headers(),
        name: "Uit",
        vendorName: "Uit BV",
        contactEmail: "api@uit.example",
        redirectUris: ["https://uit.example/callback"],
        maxScopes: ["certificates:read"],
      }),
      /OAUTH_PROVIDER_ENABLED/,
    );
  }));

test("with OAUTH_PROVIDER_ENABLED=1, the provider and its hardening are added", () =>
  withTestTransaction(async () => {
    process.env.OAUTH_PROVIDER_ENABLED = "1";
    try {
      const options = createBetterAuthOptions();
      assert.deepStrictEqual(
        options.plugins.map((plugin) => plugin.id),
        [
          "email-otp",
          "jwt",
          "oauth-provider",
          "bearer-tokens-only",
          "otp-cooldown",
        ],
      );
      assert.ok("disabledPaths" in options);
      assert.ok(options.disabledPaths?.includes("/oauth2/register"));
      assert.ok("logger" in options);

      const auth = getBetterAuth();
      assert.strictEqual(typeof auth.api.oauth2Continue, "function");
      // Not under the issuer path: RFC 8414's address at the host root
      // (/.well-known/oauth-authorization-server/api/auth) is a route in
      // apps/web that uses the plugin's helper.
      const underIssuer = await request(
        "GET",
        "/.well-known/oauth-authorization-server",
      );
      assert.strictEqual(underIssuer.status, 404);
      const metadata = await authServerMetadataResponse(
        new Request(
          "http://localhost:3000/.well-known/oauth-authorization-server/api/auth",
        ),
      );
      assert.strictEqual(metadata.status, 200);
      assert.strictEqual(
        ((await metadata.json()) as { issuer: string }).issuer,
        "http://localhost:3000/api/auth",
      );
      for (const path of [
        "/oauth2/register",
        "/oauth2/introspect",
        "/oauth2/revoke",
        "/oauth2/continue",
        "/oauth2/consent",
        "/oauth2/par",
      ]) {
        const response = await request("POST", path);
        assert.strictEqual(response.status, 404, path);
      }
    } finally {
      delete process.env.OAUTH_PROVIDER_ENABLED;
    }
  }));

test("OAUTH_PROVIDER_ENABLED takes the values API_V1_ENABLED takes: 1 or true", () =>
  withTestTransaction(async () => {
    const cases = [
      ["1", true],
      ["true", true],
      ["", false],
      ["0", false],
      ["false", false],
      ["yes", false],
      ["TRUE", false],
    ] as const;
    try {
      for (const [value, enabled] of cases) {
        process.env.OAUTH_PROVIDER_ENABLED = value;
        assert.strictEqual(
          createBetterAuthOptions().plugins.some(
            (plugin) => plugin.id === "oauth-provider",
          ),
          enabled,
          value,
        );
      }
    } finally {
      delete process.env.OAUTH_PROVIDER_ENABLED;
    }
  }));

test("staff and impersonation checks", () => {
  assert.strictEqual(isSystemAdmin("info@nationaalwatersportdiploma.nl"), true);
  assert.strictEqual(isSystemAdmin("someone@example.com"), false);
  assert.strictEqual(isSystemAdmin(undefined), false);

  assert.strictEqual(
    isImpersonating(new Headers({ cookie: "a=1; impersonated_user_id=x" })),
    true,
  );
  assert.strictEqual(
    isImpersonating(new Headers({ cookie: "not_impersonated_user_id=x" })),
    false,
  );
  assert.strictEqual(isImpersonating(new Headers()), false);
});

test("the provider's logger never writes a database error's message or values", () => {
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
