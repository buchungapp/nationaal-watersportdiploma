import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { test } from "node:test";
import { OPENAPI_CACHE_CONTROL } from "@nawadi/api-contract";
import { GET } from "../app/openapi.json/route.ts";
import { referenceOperations } from "./reference.ts";

// The committed document, read from the contract package itself.
const committed: unknown = JSON.parse(
  readFileSync(
    createRequire(import.meta.url).resolve("@nawadi/api-contract/openapi.json"),
    "utf8",
  ),
);

test("/openapi.json serves the contract's committed document", async () => {
  const response = GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), OPENAPI_CACHE_CONTROL);
  assert.match(
    response.headers.get("Content-Type") ?? "",
    /^application\/json/,
  );
  assert.deepEqual(await response.json(), committed);
});

// The site's page tree (lib/source.ts) joins the MDX pages, which only the
// fumadocs-mdx build can load, and the reference pages generated from the
// OpenAPI document. Stand in an empty set for the MDX pages, so the test reads
// the generated pages exactly as the site builds them.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "collections/server") return next(specifier, context);
    const stub =
      "export const docs = { toFumadocsSource: () => ({ files: [] }) };";
    return {
      url: `data:text/javascript,${encodeURIComponent(stub)}`,
      shortCircuit: true,
    };
  },
});

test("every operation gets its own reference page, at the address the guides link to", async () => {
  const { source } = await import("../lib/source.ts");
  const generated = source
    .getPages()
    .map((page) => ({
      url: page.url,
      method: (page.data as { _openapi?: { method?: string } })._openapi
        ?.method,
    }))
    .sort((a, b) => a.url.localeCompare(b.url));
  const expected = referenceOperations
    .map((operation) => ({ url: operation.url, method: operation.method }))
    .sort((a, b) => a.url.localeCompare(b.url));
  assert.ok(expected.length > 0);
  assert.equal(new Set(expected.map((page) => page.url)).size, expected.length);
  assert.deepEqual(generated, expected);
});
