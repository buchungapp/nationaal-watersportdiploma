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

test("the precedence table follows the contract's order", () => {
  assert.ok(page);
  const section = page.prose.slice(
    page.prose.indexOf("## When several errors apply"),
  );
  const rows = [...section.matchAll(/^\| (\d+) \|.*\| `([a-z_]+)` \|$/gm)].map(
    (match) => match[2],
  );
  assert.deepEqual(
    rows,
    ERROR_PRECEDENCE.map((entry) => entry.code),
  );
});
