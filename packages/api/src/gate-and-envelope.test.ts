import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  CurrentPrincipal,
  getRequiredScope,
  PartnerGroup,
  ScopeGate,
} from "@nawadi/api-contract";
import { Cause, Context, Effect, Exit, Layer } from "effect";

import { boundDetails, describeFailure } from "./envelope.ts";
import { notFoundResponse } from "./mount.ts";
import { scopeGateLayer } from "./scope-gate.ts";
import { readError } from "./test-harness.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

async function gate() {
  const context = await Effect.runPromise(
    Layer.build(scopeGateLayer).pipe(Effect.scoped),
  );
  return Context.get(context, ScopeGate);
}

const principal = (scopes: ReadonlyArray<"certificates:read">) => ({
  appId: "app",
  connectionId: "connection",
  locationId: "location",
  scopes,
});

test("the gate treats an endpoint without a scope annotation as a defect", async () => {
  const middleware = await gate();
  const endpoint = { identifier: "unannotated", annotations: Context.empty() };
  const exit = await Effect.runPromiseExit(
    middleware(
      Effect.succeed("handled") as never,
      {
        endpoint,
        group: PartnerGroup,
      } as never,
    ).pipe(
      Effect.provideService(CurrentPrincipal, principal(["certificates:read"])),
    ) as Effect.Effect<unknown, unknown>,
  );
  assert.ok(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
});

test("the gate lets an annotated endpoint through only with its scope", async () => {
  const middleware = await gate();
  const endpoint = PartnerGroup.endpoints.listCertificates;
  const run = (scopes: ReadonlyArray<"certificates:read">) =>
    Effect.runPromiseExit(
      middleware(
        Effect.succeed("handled") as never,
        {
          endpoint,
          group: PartnerGroup,
        } as never,
      ).pipe(
        Effect.provideService(CurrentPrincipal, principal(scopes)),
      ) as Effect.Effect<unknown, unknown>,
    );
  assert.deepEqual(await run(["certificates:read"]), Exit.succeed("handled"));
  const refused = await run([]);
  assert.ok(Exit.isFailure(refused) && Cause.hasFails(refused.cause));
});

test("every endpoint behind the bearer carries a scope requirement", () => {
  for (const endpoint of Object.values(PartnerGroup.endpoints))
    assert.notEqual(getRequiredScope(endpoint), undefined, endpoint.identifier);
});

test("details are bounded to 20 items of at most 200 characters", () => {
  const bounded = boundDetails(
    Array.from({ length: 25 }, (_, i) => ({
      path: `query.p${i}`,
      message: "x".repeat(500),
    })),
  );
  assert.equal(bounded.length, 20);
  for (const detail of bounded) assert.equal(detail.message.length, 200);
});

test("an unexpected error is described by class and stack frames, never its message", () => {
  const error = new RangeError("Sanne van der Berg, 2014-03-09", {
    cause: Object.assign(new Error("Key (email)=(a@b.nl)"), { code: "23505" }),
  });
  const described = describeFailure(error);
  assert.equal(described.error_class, "RangeError");
  assert.equal(described.error_causes, "Error");
  const text = JSON.stringify(described);
  assert.ok(!text.includes("Sanne"));
  assert.ok(!text.includes("a@b.nl"));
  assert.match(described.stack ?? "", /^\s+at /);
});

test("a message line that looks like a stack frame stays out of the log", () => {
  const error = new Error("Refused\n    at Sanne van der Berg (2014-03-09)");
  const described = describeFailure(error);
  assert.ok(!JSON.stringify(described).includes("Sanne"));
  assert.match(described.stack ?? "", /gate-and-envelope\.test\.ts/);
});

test("a body that is not an envelope is reported by its field names only", async () => {
  const response = Response.json({ items: [{ name: "Sanne van der Berg" }] });
  await assert.rejects(
    readError(response),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes("items") &&
      !error.message.includes("Sanne"),
  );
});

test("the light 404 matches the contract's envelope", async () => {
  const response = notFoundResponse("req-1");
  assert.equal(response.status, 404);
  const error = await readError(response);
  assert.deepEqual(error, {
    code: "not_found",
    message: "There is no such operation.",
    docUrl:
      "https://developers.nationaalwatersportdiploma.nl/docs/api/errors#not_found",
    requestId: "req-1",
  });
});

test("the web app rewrites the API host, and only that host, before every route", async () => {
  // The PostHog wrapper insists on its settings when the config loads.
  // @effect-diagnostics-next-line processEnv:off
  process.env.POSTHOG_PROJECT_ID ??= "placeholder";
  // @effect-diagnostics-next-line processEnv:off
  process.env.POSTHOG_API_KEY ??= "placeholder";
  const exported = (
    await import(
      pathToFileURL(path.resolve(here, "../../../apps/web/next.config.mjs"))
        .href
    )
  ).default as
    | { rewrites: () => Promise<unknown> }
    | ((
        phase: string,
        options: object,
      ) => Promise<{ rewrites: () => Promise<unknown> }>);
  // The PostHog wrapper exports a function of the build phase.
  const config =
    typeof exported === "function"
      ? await exported("phase-production-build", { defaultConfig: {} })
      : exported;
  const rewrites = (await config.rewrites()) as {
    beforeFiles: Array<{
      source: string;
      destination: string;
      has?: Array<{ type: string; value?: string }>;
    }>;
  };
  assert.equal(rewrites.beforeFiles.length, 2);
  for (const rule of rewrites.beforeFiles) {
    assert.deepEqual(rule.has, [
      { type: "host", value: "api\\.nationaalwatersportdiploma\\.nl" },
    ]);
    // Next matches the host value as ^value$ against the host name.
    const host = new RegExp(`^${rule.has?.[0]?.value}$`);
    assert.ok(host.test("api.nationaalwatersportdiploma.nl"));
    assert.ok(!host.test("www.nationaalwatersportdiploma.nl"));
    assert.ok(!host.test("api-nationaalwatersportdiploma.nl"));
  }
  const [fallback, api] = rewrites.beforeFiles;
  assert.deepEqual(
    { source: fallback?.source, destination: fallback?.destination },
    {
      source: "/:path((?!v1(?:/|$)).*)",
      destination: "/api/api-host-fallback",
    },
  );
  assert.deepEqual(
    { source: api?.source, destination: api?.destination },
    { source: "/v1/:path*", destination: "/api/v1/:path*" },
  );
  // Both sources as Next compiles them into the routes manifest, with the web
  // app's own copy of Next: the fallback takes every path but /v1 and /v1/...,
  // the API rule takes exactly those.
  const { buildCustomRoute } = createRequire(
    path.resolve(here, "../../../apps/web/package.json"),
  )("next/dist/lib/build-custom-route") as {
    buildCustomRoute: (
      type: "rewrite",
      route: { source: string; destination: string },
    ) => { regex: string };
  };
  const compiled = (rule: { source: string; destination: string }) =>
    new RegExp(buildCustomRoute("rewrite", rule).regex);
  if (fallback === undefined || api === undefined) assert.fail("two rewrites");
  const [fallbackSource, apiSource] = [compiled(fallback), compiled(api)];
  for (const pathname of [
    "/",
    "/api/auth/oauth2/token",
    "/api/v1/certificates",
    "/v10",
    "/_next/static/x.js",
    "/login",
  ]) {
    assert.ok(fallbackSource.test(pathname), pathname);
    assert.ok(!apiSource.test(pathname), pathname);
  }
  for (const pathname of ["/v1", "/v1/", "/v1/certificates"]) {
    assert.ok(!fallbackSource.test(pathname), pathname);
    assert.ok(apiSource.test(pathname), pathname);
  }
});
