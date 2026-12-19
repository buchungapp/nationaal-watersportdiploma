import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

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

/**
 * The modules a source file names, read from its syntax tree: `static` for
 * import and export declarations, `dynamic` for `import()` calls. A computed
 * specifier or a `require()` call fails the test, since neither can be
 * checked.
 */
async function moduleImports(
  file: string,
): Promise<{ static: Array<string>; dynamic: Array<string> }> {
  const source = await readFile(file, "utf8");
  const found = { static: [] as Array<string>, dynamic: [] as Array<string> };
  const literal = (node: ts.Node | undefined, what: string) => {
    assert.ok(
      node !== undefined && ts.isStringLiteralLike(node),
      `${file}: ${what} with a computed specifier`,
    );
    return node.text;
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined)
        found.static.push(literal(node.moduleSpecifier, "an import"));
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      found.static.push(
        literal(node.moduleReference.expression, "import = require"),
      );
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "require"
    ) {
      assert.fail(`${file} calls require`);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      found.dynamic.push(literal(node.arguments[0], "a dynamic import"));
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  return found;
}

test("the light mount imports only the contract's constants", async () => {
  const imports = await moduleImports(path.join(here, "mount.ts"));
  assert.deepEqual(imports.static.sort(), [
    "@nawadi/api-contract/constants",
    "node:crypto",
  ]);
  assert.deepEqual(imports.dynamic, []);
  // The constants module imports nothing at all.
  assert.deepEqual(
    await moduleImports(
      path.join(repository, "packages/api-contract/src/constants.ts"),
    ),
    { static: [], dynamic: [] },
  );
});

test("the web app's mount loads the runtime only through a dynamic import", async () => {
  const route = path.join(
    repository,
    "apps/web/src/app/api/v1/[[...path]]/route.ts",
  );
  assert.deepEqual(await moduleImports(route), {
    static: ["@nawadi/api/mount", "next/server"],
    dynamic: ["@nawadi/api"],
  });
  const source = await readFile(route, "utf8");
  // Node.js is the default runtime; Edge would have to be asked for.
  assert.doesNotMatch(source, /^export const runtime/m);
  const fallback = path.join(
    repository,
    "apps/web/src/app/api/api-host-fallback/route.ts",
  );
  assert.deepEqual(await moduleImports(fallback), {
    static: ["@nawadi/api/mount"],
    dynamic: [],
  });
});
