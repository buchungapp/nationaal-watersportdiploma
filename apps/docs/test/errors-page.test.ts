import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DOCS_BASE_URL,
  ERROR_PRECEDENCE,
  ERROR_STATUS,
  ERRORS_DOC_URL,
  errorDocUrl,
} from "@nawadi/api-contract";
import { loadPages } from "./content.ts";

const codes = Object.keys(ERROR_STATUS);
const errorsUrl = new URL(ERRORS_DOC_URL);
const page = loadPages().find(
  (candidate) => candidate.url === errorsUrl.pathname,
);

test("the errors page lives where docUrl points", () => {
  assert.equal(errorsUrl.origin, DOCS_BASE_URL);
  assert.ok(page, `no page at ${errorsUrl.pathname}`);
});

// A code heading carries the code as its explicit anchor: `### `code` [#code]`.
const codeHeadings = page?.headings.filter((heading) => heading.custom) ?? [];

test("every error code in the contract has a heading whose anchor is the code", () => {
  for (const code of codes) {
    const heading = codeHeadings.find((candidate) => candidate.id === code);
    assert.ok(heading, `no heading for ${code}`);
    assert.equal(heading.text, code);
    assert.equal(new URL(errorDocUrl(code)).hash, `#${heading.id}`);
  }
});

test("every code heading on the errors page is a code the contract knows", () => {
  for (const heading of codeHeadings) {
    assert.ok(codes.includes(heading.id), `unknown code ${heading.id}`);
  }
  assert.equal(codeHeadings.length, codes.length);
});

test("each code section states the status the contract gives it", () => {
  assert.ok(page);
  for (const code of codes) {
    const start = page.prose.indexOf(`[#${code}]`);
    const section = page.prose.slice(start, page.prose.indexOf("\n#", start));
    const status = ERROR_STATUS[code as keyof typeof ERROR_STATUS];
    assert.match(section, new RegExp(`Status \`${status}\``), code);
  }
});

// How the errors page names each check of the contract's precedence list.
const checkOnPage: Record<(typeof ERROR_PRECEDENCE)[number]["check"], string> =
  {
    "API switched off or wrong host":
      "Host, and whether the API is switched on",
    "unknown route": "Operation",
    token: "Token",
    "per-app rate limit": "Rate limit of your app",
    "connection header": "`NWD-Connection` header",
    connection: "Connection",
    "per-connection rate limit": "Rate limit of the connection",
    scope: "Scope",
    path: "Path parameters",
    query: "Query",
  };

test("the precedence table follows the contract's order", () => {
  assert.ok(page);
  const start = page.prose.indexOf("## When several errors apply");
  assert.ok(start >= 0, "no precedence section");
  const section = page.prose.slice(start);
  const rows = [
    ...section.matchAll(/^\| (\d+) \| (.+?) \| `([a-z_]+)` \|$/gm),
  ].map(([, order, check, code]) => ({ order: Number(order), check, code }));
  assert.deepEqual(
    rows,
    ERROR_PRECEDENCE.map((entry, index) => ({
      order: index + 1,
      check: checkOnPage[entry.check],
      code: entry.code,
    })),
  );
});
