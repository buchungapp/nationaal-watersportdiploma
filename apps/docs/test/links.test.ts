import assert from "node:assert/strict";
import { test } from "node:test";
import { linksOf, loadPages } from "./content.ts";
import { referenceOperations } from "./reference.ts";

// Routes of the app that are not pages under content/docs.
const appRoutes = new Set(["/", "/openapi.json"]);

const pages = loadPages();

/** Every address with the anchors it has. Reference pages offer no anchors to link to. */
const targets = new Map<string, ReadonlySet<string>>([
  ...pages.map(
    (page) =>
      [page.url, new Set(page.headings.map((heading) => heading.id))] as const,
  ),
  ...referenceOperations.map(
    (operation) => [operation.url, new Set<string>()] as const,
  ),
]);

test("the pages under content/docs have distinct addresses", () => {
  assert.equal(new Set(pages.map((page) => page.url)).size, pages.length);
});

test("no page repeats a heading anchor", () => {
  for (const page of pages) {
    const ids = page.headings.map((heading) => heading.id);
    assert.deepEqual(
      ids.filter((id, index) => ids.indexOf(id) !== index),
      [],
      page.url,
    );
  }
});

test("every internal link and anchor in content/docs resolves", () => {
  const broken: string[] = [];
  for (const page of pages) {
    for (const link of linksOf(page)) {
      if (/^(https?:|mailto:)/.test(link)) continue;
      if (!link.startsWith("/") && !link.startsWith("#")) {
        broken.push(`${page.url}: ${link} (use an absolute path)`);
        continue;
      }
      const [pathPart = "", anchor] = link.split("#", 2);
      const target = pathPart === "" ? page.url : pathPart.replace(/\/$/, "");
      if (appRoutes.has(pathPart) && anchor === undefined) continue;
      const anchors = targets.get(target);
      if (anchors === undefined) {
        broken.push(`${page.url}: ${link} (no such page)`);
      } else if (anchor !== undefined && !anchors.has(anchor)) {
        broken.push(`${page.url}: ${link} (no such anchor)`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test("the reference overview links every operation", () => {
  const overview = pages.find((page) => page.url === "/docs/api/reference");
  assert.ok(overview, "content/docs/api/reference/index.mdx");
  const links = new Set(linksOf(overview));
  for (const operation of referenceOperations) {
    assert.ok(links.has(operation.url), operation.operationId);
  }
});
