// The page reader is what the link and example tests rely on: a code block it
// misses is checked as prose, and a link it misses is not checked at all.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { contentDir, linksOf, parseSource } from "./content.ts";

const file = path.join(contentDir, "api", "example.mdx");

test("an indented code block is a code block, not prose", () => {
  const page = parseSource(
    [
      "## Steps",
      "",
      "1. Request a token:",
      "",
      "   ```bash",
      "   # not a heading",
      "   curl https://example.com",
      "   ```",
      "",
      "Done.",
    ].join("\n"),
    file,
  );
  assert.deepEqual(
    page.headings.map((heading) => heading.text),
    ["Steps"],
  );
  assert.deepEqual(
    page.codeBlocks.map((block) => ({ lang: block.lang, code: block.code })),
    [{ lang: "bash", code: "# not a heading\ncurl https://example.com" }],
  );
  assert.match(page.prose, /Done\./);
});

test("reference-style link definitions are links", () => {
  const page = parseSource(
    [
      "See [the errors][errors] and [limits].",
      "",
      "[errors]: /docs/api/errors#forbidden",
      "  [limits]: </docs/api/rate-limits>",
    ].join("\n"),
    file,
  );
  assert.deepEqual(linksOf(page), [
    "/docs/api/errors#forbidden",
    "/docs/api/rate-limits",
  ]);
});
