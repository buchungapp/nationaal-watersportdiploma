import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { type ApiRuntime, apiEnabled, createApiMount } from "./mount.ts";
import { readError } from "./test-harness.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repository = path.resolve(here, "../../..");

function mount(enabled: boolean) {
  const calls = { load: 0, requests: [] as Array<string> };
  const handler = createApiMount({
    enabled: () => enabled,
    load: async (): Promise<ApiRuntime> => {
      calls.load++;
      return {
        handleRequest: async (request) => {
          calls.requests.push(
            `${new URL(request.url).pathname}${new URL(request.url).search} ${request.headers.get("X-Request-Id")}`,
          );
          return new Response("ok");
        },
      };
    },
    defer: () => {},
  });
  return { handler, calls };
}

test("the switch reads 1 or true; anything else is off", () => {
  assert.equal(apiEnabled({}), false);
  assert.equal(apiEnabled({ API_V1_ENABLED: "" }), false);
  assert.equal(apiEnabled({ API_V1_ENABLED: "0" }), false);
  assert.equal(apiEnabled({ API_V1_ENABLED: "false" }), false);
  assert.equal(apiEnabled({ API_V1_ENABLED: "1" }), true);
  assert.equal(apiEnabled({ API_V1_ENABLED: "true" }), true);
});

test("switched off, every path answers the enveloped 404 and the runtime is never loaded", async () => {
  const { handler, calls } = mount(false);
  for (const [method, url] of [
    ["GET", "https://api.nationaalwatersportdiploma.nl/api/v1/certificates"],
    ["GET", "https://api.nationaalwatersportdiploma.nl/api/v1/openapi.json"],
    ["POST", "https://www.nationaalwatersportdiploma.nl/api/v1/anything/else"],
    ["GET", "https://www.nationaalwatersportdiploma.nl/api/v1"],
  ] as const) {
    const response = await handler(new Request(url, { method }));
    assert.equal(response.status, 404);
    const error = await readError(response);
    assert.equal(error.code, "not_found");
    assert.equal(error.requestId, response.headers.get("X-Request-Id"));
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  }
  assert.equal(calls.load, 0);
});

test("switched on, the mount strips /api and keeps the query and request id", async () => {
  const { handler, calls } = mount(true);
  await handler(
    new Request(
      "https://api.nationaalwatersportdiploma.nl/api/v1/certificates?limit=2",
      { headers: { "X-Request-Id": "abc" } },
    ),
  );
  await handler(
    new Request("https://api.nationaalwatersportdiploma.nl/api/v1"),
  );
  assert.equal(calls.load, 2);
  assert.equal(calls.requests[0], "/v1/certificates?limit=2 abc");
  assert.match(calls.requests[1] ?? "", /^\/v1 [0-9a-f-]{36}$/);
});

test("a runtime that cannot load answers 500 in the envelope", async () => {
  const reports: Array<Record<string, string | undefined>> = [];
  const handler = createApiMount({
    enabled: () => true,
    load: async () => {
      throw new Error("module graph broken");
    },
    defer: () => {},
    report: (_event, fields) => reports.push(fields),
  });
  const response = await handler(
    new Request(
      "https://api.nationaalwatersportdiploma.nl/api/v1/certificates",
    ),
  );
  assert.equal(response.status, 500);
  assert.equal((await readError(response)).code, "internal_error");
  assert.equal(reports[0]?.error_class, "Error");
  assert.ok(!JSON.stringify(reports).includes("module graph broken"));
});

/** The static imports of a module, from its source. */
async function staticImports(file: string): Promise<Array<string>> {
  const source = await readFile(file, "utf8");
  return [
    ...source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gms),
  ]
    .map((match) => match[1] ?? "")
    .concat(
      [...source.matchAll(/^\s*import\s+"([^"]+)"/gm)].map((m) => m[1] ?? ""),
    );
}

test("the light mount imports only the contract's constants", async () => {
  assert.deepEqual((await staticImports(path.join(here, "mount.ts"))).sort(), [
    "@nawadi/api-contract/constants",
    "node:crypto",
  ]);
  // The constants module imports nothing at all.
  assert.deepEqual(
    await staticImports(
      path.join(repository, "packages/api-contract/src/constants.ts"),
    ),
    [],
  );
});

test("the web app's mount loads the runtime only through a dynamic import", async () => {
  const route = path.join(
    repository,
    "apps/web/src/app/api/v1/[[...path]]/route.ts",
  );
  assert.deepEqual((await staticImports(route)).sort(), [
    "@nawadi/api/mount",
    "next/server",
  ]);
  const source = await readFile(route, "utf8");
  assert.match(source, /await import\("@nawadi\/api"\)/);
  // Node.js is the default runtime; Edge would have to be asked for.
  assert.doesNotMatch(source, /^export const runtime/m);
  const fallback = path.join(
    repository,
    "apps/web/src/app/api/api-host-fallback/route.ts",
  );
  assert.deepEqual(await staticImports(fallback), ["@nawadi/api/mount"]);
});
