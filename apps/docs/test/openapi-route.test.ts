import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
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

test("every operation gets its own reference page", () => {
  const urls = referenceOperations.map((operation) => operation.url);
  assert.ok(urls.length > 0);
  assert.equal(new Set(urls).size, urls.length);
});
